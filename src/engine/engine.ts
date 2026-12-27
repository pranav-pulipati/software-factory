import { randomUUID } from 'node:crypto'
import type { Store } from '../kernel/store.ts'
import type { Run, RunStatus, Step } from '../kernel/types.ts'

/** Retrying cannot help. */
export class Fatal extends Error {
  override name = 'Fatal'
}
/** Capacity is exhausted. The run sleeps until `until`; the step does not lose an attempt. */
export class Parked extends Error {
  override name = 'Parked'
  until: number
  constructor(message: string, until: number) {
    super(message)
    this.until = until
  }
}
export class Suspend extends Error {
  override name = 'Suspend'
  waitName: string
  constructor(n: string) {
    super(`waiting for ${n}`)
    this.waitName = n
  }
}
class Cancelled extends Error {
  override name = 'Cancelled'
}

type Serial = boolean | 'shared'
export interface StepInfo {
  attempt: number
  signal: AbortSignal
  key: string
  run: string
}
export interface Ctx {
  run: Run
  signal: AbortSignal
  /** Runs `fn` once. Its JSON result is stored and returned on every later replay. */
  step<T>(key: string, fn: (info: StepInfo) => Promise<T> | T, opts?: { attempts?: number; backoffMs?: number }): Promise<T>
  /** Suspends the run until the owner sends the named signal. */
  wait<T>(name: string): Promise<T>
}
export type Workflow = (ctx: Ctx, input: any) => Promise<unknown>

type Row = Record<string, any>
const TERMINAL: RunStatus[] = ['done', 'failed', 'cancelled']

/**
 * A durable workflow engine over SQLite. Workflow functions replay from the top after a crash,
 * and completed steps return their stored results, so workflow code outside steps must be
 * deterministic with respect to stored state.
 */
export class Engine {
  #store: Store
  #workflows = new Map<string, { fn: Workflow; serial: Serial }>()
  #active = new Map<string, { abort: AbortController; done: Promise<void> }>()
  #timer: NodeJS.Timeout | undefined
  #stopping = false

  constructor(store: Store) {
    this.#store = store
  }
  /** Serial workflows of one project run one after another, in the order they were started. */
  /** `serial` runs of a project wait for each other. `shared` ones run beside each other, and wait only for the serial ones. */
  define(name: string, fn: Workflow, o: { serial?: Serial } = {}) {
    this.#workflows.set(name, { fn, serial: o.serial ?? false })
  }

  start(project: string, workflow: string, input: Record<string, unknown> = {}, id = randomUUID()): string {
    if (!this.#workflows.has(workflow)) throw new Error(`unknown workflow ${workflow}`)
    const now = Date.now()
    this.#store.tx(() => {
      const added = this.#store.run(
        'INSERT OR IGNORE INTO runs(id,project,workflow,status,input,created,updated) VALUES(?,?,?,?,?,?,?)',
        id,
        project,
        workflow,
        'queued',
        JSON.stringify(input),
        now,
        now,
      )
      if (added.changes) this.#store.emit(project, 'run.queued', { workflow }, 'factory', id)
    })
    this.tick()
    return id
  }

  get(id: string): Run | undefined {
    const r = this.#store.get('SELECT * FROM runs WHERE id=?', id)
    return r && this.#row(r)
  }
  runs(project?: string): Run[] {
    return (
      project
        ? this.#store.all('SELECT * FROM runs WHERE project=? ORDER BY created DESC', project)
        : this.#store.all('SELECT * FROM runs ORDER BY created DESC')
    ).map((r) => this.#row(r))
  }
  /** What a finished step came to, or nothing. */
  outcome(run: string, key: string): any {
    const x = this.#store.get("SELECT output FROM steps WHERE run=? AND key=? AND status='done'", run, key) as
      { output: string } | undefined
    return x && JSON.parse(x.output)
  }
  steps(run: string): Step[] {
    return this.#store.all(
      'SELECT run,key,status,attempt,started,ended,error FROM steps WHERE run=? ORDER BY started, rowid',
      run,
    ) as Step[]
  }
  #row(r: any): Run {
    return {
      id: r.id,
      project: r.project,
      workflow: r.workflow,
      status: r.status,
      input: JSON.parse(r.input),
      waitingFor: r.waiting_for,
      wakeAt: r.wake_at,
      error: r.error,
      created: r.created,
      updated: r.updated,
    }
  }

  /** Call once at start-up: anything marked running belonged to a process that died. */
  recover() {
    const lost = this.#store.all("SELECT id,project FROM runs WHERE status='running'")
    this.#store.tx(() => {
      for (const r of lost) {
        this.#set(r.id, 'queued')
        this.#store.emit(r.project, 'run.recovered', {}, 'factory', r.id)
      }
      this.#store.run("UPDATE sessions SET status='failed', ended=?, summary='Interrupted by a restart' WHERE status='running'", Date.now())
    })
    this.#timer = setInterval(() => this.tick(), 1000)
    this.#timer.unref()
    this.tick()
    return lost.length
  }
  async stop() {
    this.#stopping = true
    clearInterval(this.#timer)
    const active = [...this.#active.values()]
    for (const a of active) a.abort.abort(new Error('shutdown'))
    await Promise.allSettled(active.map((a) => a.done))
  }

  signal(run: string, name: string, value: unknown, actor = 'owner') {
    const r = this.get(run)
    if (!r) throw new Error(`no run ${run}`)
    if (TERMINAL.includes(r.status)) throw new Error(`run is already ${r.status}`)
    this.#store.tx(() => {
      this.#store.run(
        'INSERT INTO signals(run,name,value,ts) VALUES(?,?,?,?) ON CONFLICT(run,name) DO UPDATE SET value=excluded.value,ts=excluded.ts',
        run,
        name,
        JSON.stringify(value ?? null),
        Date.now(),
      )
      this.#store.emit(r.project, 'signal.received', { name, value }, actor, run)
      if (r.status === 'waiting' && r.waitingFor === name) this.#set(run, 'queued')
    })
    this.tick()
  }
  cancel(run: string, actor = 'owner') {
    const r = this.get(run)
    if (!r || TERMINAL.includes(r.status)) return
    this.#store.tx(() => {
      this.#set(run, 'cancelled')
      this.#store.emit(r.project, 'run.cancelled', {}, actor, run)
    })
    this.#active.get(run)?.abort.abort(new Cancelled('cancelled by owner'))
  }
  /** Give a failed run another chance. Finished steps are kept; failed ones start again. */
  retry(run: string, patch: Record<string, unknown> = {}, actor = 'owner') {
    const r = this.get(run)
    if (r?.status !== 'failed') throw new Error('only failed runs can be retried')
    this.#store.tx(() => {
      this.#store.run("DELETE FROM steps WHERE run=? AND status!='done'", run)
      this.#store.run('UPDATE runs SET input=? WHERE id=?', JSON.stringify({ ...r.input, ...patch }), run)
      this.#set(run, 'queued')
      this.#store.emit(r.project, 'run.retried', patch, actor, run)
    })
    this.tick()
  }
  /** Adds to what a run was asked for, while it runs. */
  amend(run: string, patch: Record<string, unknown>) {
    const r = this.get(run)
    if (r && !TERMINAL.includes(r.status))
      this.#store.run('UPDATE runs SET input=? WHERE id=?', JSON.stringify({ ...r.input, ...patch }), run)
  }
  /** Stop work on a paused project without losing it. */
  interrupt(project: string) {
    for (const r of this.runs(project)) if (r.status === 'running') this.#active.get(r.id)?.abort.abort(new Error('paused'))
  }
  async settled(run: string): Promise<Run> {
    for (;;) {
      const a = this.#active.get(run)
      if (a) await a.done
      const r = this.get(run)!
      if ([...TERMINAL, 'waiting', 'parked'].includes(r.status)) return r
      await new Promise((f) => setTimeout(f, 20))
    }
  }

  #set(id: string, status: RunStatus, extra: { waitingFor?: string; wakeAt?: number; error?: string } = {}) {
    this.#store.run(
      'UPDATE runs SET status=?,waiting_for=?,wake_at=?,error=?,updated=? WHERE id=?',
      status,
      extra.waitingFor ?? null,
      extra.wakeAt ?? null,
      extra.error ?? null,
      Date.now(),
      id,
    )
  }

  /** Work that waits for the model plan tries again now, because the plan is another one. */
  wake() {
    this.#store.run("UPDATE runs SET wake_at=? WHERE status='parked'", Date.now())
    this.tick()
  }
  tick() {
    if (this.#stopping) return
    const due = this.#store.all(
      `SELECT runs.* FROM runs JOIN projects ON projects.id=runs.project
      WHERE projects.paused=0 AND (status='queued' OR (status='parked' AND wake_at<=?)) ORDER BY runs.created`,
      Date.now(),
    )
    for (const r of due) if (!this.#active.has(r.id) && !this.#blocked(r)) this.#launch(this.#row(r))
  }
  #blocked(r: Row) {
    const mine = this.#workflows.get(r.workflow)?.serial
    if (!mine) return false
    const excludes = (workflow: string) => {
      const other = this.#workflows.get(workflow)?.serial
      return !!other && !(mine === 'shared' && other === 'shared')
    }
    // A cancelled run keeps its place until its last step has really stopped.
    for (const id of this.#active.keys()) {
      const x = this.get(id)!
      if (id !== r.id && x.project === r.project && excludes(x.workflow)) return true
    }
    return this.#store
      .all(
        "SELECT workflow FROM runs WHERE project=? AND id!=? AND (status IN ('running','waiting','parked') OR (status='queued' AND (created<? OR (created=? AND id<?))))",
        r.project,
        r.id,
        r.created,
        r.created,
        r.id,
      )
      .some((x) => excludes(x.workflow))
  }

  #launch(run: Run) {
    const abort = new AbortController()
    this.#store.tx(() => {
      this.#set(run.id, 'running')
      this.#store.emit(run.project, 'run.running', { workflow: run.workflow }, 'factory', run.id)
    })
    const done = this.#execute(run, abort).finally(() => {
      this.#active.delete(run.id)
      if (!this.#stopping)
        setImmediate(() => {
          if (!this.#stopping) this.tick()
        })
    })
    this.#active.set(run.id, { abort, done })
  }

  async #execute(run: Run, abort: AbortController) {
    const finish = (status: RunStatus, extra: { waitingFor?: string; wakeAt?: number; error?: string } = {}, data = {}) =>
      this.#store.tx(() => {
        if (this.get(run.id)!.status === 'cancelled') return
        this.#set(run.id, status, extra)
        this.#store.emit(run.project, `run.${status}`, { workflow: run.workflow, ...data }, 'factory', run.id)
      })
    try {
      const wf = this.#workflows.get(run.workflow)
      if (!wf) throw new Fatal(`workflow ${run.workflow} no longer exists`)
      await wf.fn(this.#ctx(run, abort.signal), run.input)
      finish('done')
    } catch (e: any) {
      if (abort.signal.aborted) {
        // Shutdown or pause: go back in the queue so the work resumes. Cancellation is already recorded.
        if (!(abort.signal.reason instanceof Cancelled)) finish('queued')
      } else if (e instanceof Suspend) {
        // The signal may have arrived between the check and now.
        if (this.#store.get('SELECT 1 FROM signals WHERE run=? AND name=?', run.id, e.waitName)) finish('queued')
        else finish('waiting', { waitingFor: e.waitName }, { waitingFor: e.waitName })
      } else if (e instanceof Parked) finish('parked', { wakeAt: e.until, error: e.message }, { until: e.until, reason: e.message })
      else finish('failed', { error: String(e?.message ?? e).slice(0, 4000) }, { error: String(e?.message ?? e).slice(0, 1000) })
    }
  }

  #ctx(run: Run, signal: AbortSignal): Ctx {
    const s = this.#store
    return {
      run,
      signal,
      step: async (key, fn, opts = {}) => {
        const prev = s.get('SELECT * FROM steps WHERE run=? AND key=?', run.id, key)
        if (prev?.status === 'done') return JSON.parse(prev.output)
        const max = opts.attempts ?? 2
        // An interrupted attempt does not count: the step did not fail, the process did.
        let attempt = prev?.status === 'failed' ? prev.attempt : (prev?.attempt ?? 1) - 1
        for (;;) {
          signal.throwIfAborted()
          attempt++
          s.run(
            `INSERT INTO steps(run,key,status,attempt,started) VALUES(?,?,'running',?,?)
            ON CONFLICT(run,key) DO UPDATE SET status='running',attempt=excluded.attempt,started=excluded.started,ended=NULL,error=NULL`,
            run.id,
            key,
            attempt,
            Date.now(),
          )
          s.emit(run.project, 'step.started', { key, attempt }, 'factory', run.id)
          try {
            const out = await fn({ attempt, signal, key, run: run.id })
            signal.throwIfAborted()
            const text = JSON.stringify(out ?? null)
            s.tx(() => {
              s.run("UPDATE steps SET status='done',output=?,ended=? WHERE run=? AND key=?", text, Date.now(), run.id, key)
              s.emit(run.project, 'step.done', { key, attempt }, 'factory', run.id)
            })
            return JSON.parse(text)
          } catch (e: any) {
            if (signal.aborted || e instanceof Parked || e instanceof Suspend) throw e
            const message = String(e?.message ?? e).slice(0, 4000)
            s.tx(() => {
              s.run("UPDATE steps SET status='failed',error=?,ended=? WHERE run=? AND key=?", message, Date.now(), run.id, key)
              s.emit(run.project, 'step.failed', { key, attempt, error: message.slice(0, 1000) }, 'factory', run.id)
            })
            if (e instanceof Fatal || attempt >= max) throw e
            await new Promise<void>((ok, no) => {
              const t = setTimeout(ok, (opts.backoffMs ?? 1000) * 2 ** (attempt - 1))
              signal.addEventListener(
                'abort',
                () => {
                  clearTimeout(t)
                  no(signal.reason)
                },
                { once: true },
              )
            })
          }
        }
      },
      wait: async (name) => {
        const r = s.get('SELECT value FROM signals WHERE run=? AND name=?', run.id, name)
        if (!r) throw new Suspend(name)
        return JSON.parse(r.value)
      },
    }
  }
}

/** For something that is awaited only later, or by nobody when others stop first. Its error still reaches whoever awaits it, and does not end the process meanwhile. */
export const heard = <T>(p: Promise<T>): Promise<T> => {
  p.catch(() => {})
  return p
}
/**
 * Waits for every branch before failing, so that no step is still running when the run is parked,
 * suspended or marked failed. Shutdown wins over parking, parking over waiting, waiting over errors.
 */
export async function all<T>(branches: Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(branches)
  const errors = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason] : []))
  if (errors.length) throw errors.find((e) => e instanceof Parked) ?? errors.find((e) => e instanceof Suspend) ?? errors[0]
  return settled.map((s) => (s as PromiseFulfilledResult<T>).value)
}
