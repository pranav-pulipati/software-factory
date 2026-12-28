import { somebody } from './asker.ts'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  AgentSession,
  ClaimState,
  Edge,
  Evidence,
  FactoryEvent,
  GraphNode,
  NodeKind,
  ProductMap,
  Project,
  ProjectSettings,
  Relation,
  Role,
} from './types.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, idea TEXT NOT NULL, created INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, ts INTEGER NOT NULL,
  type TEXT NOT NULL, actor TEXT NOT NULL, run TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_project ON events(project, seq);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TABLE IF NOT EXISTS nodes(
  id TEXT NOT NULL, project TEXT NOT NULL REFERENCES projects(id), kind TEXT NOT NULL,
  title TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(project, id));
CREATE INDEX IF NOT EXISTS nodes_kind ON nodes(project, kind);
CREATE TABLE IF NOT EXISTS edges(
  project TEXT NOT NULL REFERENCES projects(id), src TEXT NOT NULL, rel TEXT NOT NULL, dst TEXT NOT NULL,
  PRIMARY KEY(project, src, rel, dst));
CREATE INDEX IF NOT EXISTS edges_dst ON edges(project, dst, rel);
CREATE TABLE IF NOT EXISTS evidence(
  id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), subject TEXT NOT NULL,
  kind TEXT NOT NULL, commit_id TEXT NOT NULL, pass INTEGER NOT NULL, ts INTEGER NOT NULL,
  summary TEXT NOT NULL, data TEXT NOT NULL, artifacts TEXT NOT NULL, stale INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS evidence_subject ON evidence(project, kind, subject, ts);
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, project TEXT NOT NULL, run TEXT, step TEXT, role TEXT NOT NULL,
  model TEXT NOT NULL, status TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', parent TEXT, conversation TEXT);
CREATE TABLE IF NOT EXISTS runs(
  id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), workflow TEXT NOT NULL,
  status TEXT NOT NULL, input TEXT NOT NULL, waiting_for TEXT, wake_at INTEGER, error TEXT,
  created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS steps(
  run TEXT NOT NULL REFERENCES runs(id), key TEXT NOT NULL, status TEXT NOT NULL,
  attempt INTEGER NOT NULL, output TEXT, error TEXT, started INTEGER NOT NULL, ended INTEGER,
  PRIMARY KEY(run, key));
CREATE TABLE IF NOT EXISTS signals(
  run TEXT NOT NULL REFERENCES runs(id), name TEXT NOT NULL, value TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY(run, name));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

type Row = Record<string, any>
const json = (v: unknown) => JSON.stringify(v ?? {})

/** The single authoritative store. Every state change appends an event in the same transaction. */
/** Documents about the product and its prototype are not behaviour. Any other file may be, Markdown included. */
export const isBehaviour = (f: string) =>
  !/^(README\.md|LICENSE(\.md)?|CHANGELOG\.md|docs\/(PRODUCT|ARCHITECTURE|RUNBOOK)\.md|design\/.*)$/.test(f)

/** A conversation can be gone on with by the same model, whatever its effort. */
const sameModel = (a: unknown, b: string) => String(a).split('@')[0] === b.split('@')[0]

export class Store {
  readonly db: DatabaseSync
  #listeners = new Set<(e: FactoryEvent) => void>()
  #depth = 0
  #pending: FactoryEvent[] = []

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
    this.db.exec(SCHEMA)
    // Data from before agents were known to call one another.
    for (const added of ['parent', 'conversation'])
      if (
        !this.db
          .prepare('PRAGMA table_info(sessions)')
          .all()
          .some((c) => c['name'] === added)
      )
        this.db.exec(`ALTER TABLE sessions ADD COLUMN ${added} TEXT`)
  }
  close() {
    this.db.close()
  }

  #ready = new Map<string, StatementSync>()
  /** Statements are fixed text, so each is prepared once. */
  #sql(text: string) {
    let s = this.#ready.get(text)
    if (!s) this.#ready.set(text, (s = this.db.prepare(text)))
    return s
  }
  all(sql: string, ...args: SQLInputValue[]): Row[] {
    return this.#sql(sql).all(...args) as Row[]
  }
  get(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.#sql(sql).get(...args) as Row | undefined
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.#sql(sql).run(...args)
  }

  /** Nested calls join the outer transaction. Listeners hear about events only after commit. */
  tx<T>(fn: () => T): T {
    if (this.#depth++ > 0) {
      try {
        return fn()
      } finally {
        this.#depth--
      }
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      this.#depth--
      const events = this.#pending
      this.#pending = []
      for (const e of events) for (const l of this.#listeners) l(e)
      return out
    } catch (err) {
      this.db.exec('ROLLBACK')
      this.#depth--
      this.#pending = []
      throw err
    }
  }

  // ---- events
  emit(project: string, type: string, data: Record<string, unknown> = {}, actor = 'factory', run: string | null = null) {
    const by = actor === 'owner' ? somebody() : null
    if (by) data = { ...data, ...by }
    return this.tx(() => {
      const ts = Date.now()
      const r = this.run(
        'INSERT INTO events(project,ts,type,actor,run,data) VALUES(?,?,?,?,?,?)',
        project,
        ts,
        type,
        actor,
        run,
        json(data),
      )
      const e: FactoryEvent = { seq: Number(r.lastInsertRowid), project, ts, type, actor, run, data }
      this.#pending.push(e)
      return e
    })
  }
  subscribe(fn: (e: FactoryEvent) => void) {
    this.#listeners.add(fn)
    return () => {
      this.#listeners.delete(fn)
    }
  }
  events(project: string, after = 0, limit = 500): FactoryEvent[] {
    return this.all(
      'SELECT * FROM (SELECT * FROM events WHERE project=? AND seq>? ORDER BY seq DESC LIMIT ?) ORDER BY seq',
      project,
      after,
      limit,
    ).map((r) => ({ ...r, data: JSON.parse(r.data) }) as FactoryEvent)
  }

  // ---- projects
  createProject(name: string, idea: string, settings: Partial<ProjectSettings> = {}): Project {
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || 'product'
    const id = `${slug}-${randomUUID().slice(0, 4)}`
    const full: ProjectSettings = { autonomy: 'guided', research: false, ...settings }
    return this.tx(() => {
      this.run('INSERT INTO projects(id,name,idea,created,settings) VALUES(?,?,?,?,?)', id, name, idea, Date.now(), json(full))
      this.emit(id, 'project.created', { name, idea }, 'owner')
      return this.project(id)!
    })
  }
  project(id: string): Project | undefined {
    const r = this.get('SELECT * FROM projects WHERE id=?', id)
    return (
      r && {
        id: r.id,
        name: r.name,
        idea: r.idea,
        created: r.created,
        archived: !!r.archived,
        paused: !!r.paused,
        settings: JSON.parse(r.settings),
      }
    )
  }
  projects(): Project[] {
    return this.all('SELECT id FROM projects ORDER BY created DESC').map((r) => this.project(r.id)!)
  }
  updateProject(id: string, patch: Partial<Pick<Project, 'name' | 'archived' | 'paused' | 'settings'>>, actor = 'owner') {
    this.tx(() => {
      const p = this.project(id)
      if (!p) throw new Error(`no project ${id}`)
      const n = { ...p, ...patch, settings: { ...p.settings, ...patch.settings } }
      this.run('UPDATE projects SET name=?,archived=?,paused=?,settings=? WHERE id=?', n.name, +n.archived, +n.paused, json(n.settings), id)
      this.emit(id, 'project.updated', patch, actor)
    })
  }

  // ---- graph
  putNode(
    project: string,
    n: { id: string; kind: NodeKind; title: string; status: string; data?: object },
    actor = 'factory',
    run: string | null = null,
  ) {
    this.tx(() => {
      const now = Date.now()
      this.run(
        `INSERT INTO nodes(id,project,kind,title,status,data,created,updated) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(project,id) DO UPDATE SET title=excluded.title,status=excluded.status,data=excluded.data,updated=excluded.updated`,
        n.id,
        project,
        n.kind,
        n.title,
        n.status,
        json(n.data),
        now,
        now,
      )
      this.emit(project, `${n.kind}.${n.status}`, { id: n.id, title: n.title }, actor, run)
    })
  }
  setStatus(project: string, id: string, status: string, patch: object = {}, actor = 'factory', run: string | null = null) {
    const n = this.node(project, id)
    if (!n) throw new Error(`no node ${id} in ${project}`)
    this.putNode(project, { ...n, status, data: { ...n.data, ...patch } }, actor, run)
  }
  node<D = Record<string, any>>(project: string, id: string): GraphNode<D> | undefined {
    const r = this.get('SELECT * FROM nodes WHERE project=? AND id=?', project, id)
    return r && ({ ...r, data: JSON.parse(r.data) } as GraphNode<D>)
  }
  nodes<D = Record<string, any>>(project: string, kind?: NodeKind): GraphNode<D>[] {
    const rows = kind
      ? this.all('SELECT * FROM nodes WHERE project=? AND kind=? ORDER BY created, rowid', project, kind)
      : this.all('SELECT * FROM nodes WHERE project=? ORDER BY created, rowid', project)
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }) as GraphNode<D>)
  }
  link(project: string, src: string, rel: Relation, dst: string) {
    this.run('INSERT OR IGNORE INTO edges(project,src,rel,dst) VALUES(?,?,?,?)', project, src, rel, dst)
  }
  unlink(project: string, src: string, rel: Relation) {
    this.run('DELETE FROM edges WHERE project=? AND src=? AND rel=?', project, src, rel)
  }
  edges(project: string): Edge[] {
    return this.all('SELECT src,rel,dst FROM edges WHERE project=?', project) as Edge[]
  }
  out(project: string, src: string, rel: Relation): string[] {
    return this.all('SELECT dst FROM edges WHERE project=? AND src=? AND rel=?', project, src, rel).map((r) => r.dst)
  }
  into(project: string, dst: string, rel: Relation): string[] {
    return this.all('SELECT src FROM edges WHERE project=? AND dst=? AND rel=?', project, dst, rel).map((r) => r.src)
  }

  // ---- evidence and claim state
  addEvidence(e: Omit<Evidence, 'id' | 'ts'>, run: string | null = null): Evidence {
    const full: Evidence = { ...e, id: randomUUID(), ts: Date.now() }
    this.tx(() => {
      this.run(
        'INSERT INTO evidence(id,project,subject,kind,commit_id,pass,ts,summary,data,artifacts) VALUES(?,?,?,?,?,?,?,?,?,?)',
        full.id,
        e.project,
        e.subject,
        e.kind,
        e.commit,
        +e.pass,
        full.ts,
        e.summary,
        json(e.data),
        JSON.stringify(e.artifacts),
      )
      this.emit(
        e.project,
        `evidence.${e.pass ? 'pass' : 'fail'}`,
        { subject: e.subject, kind: e.kind, commit: e.commit, summary: e.summary, evidence: full.id },
        'verifier',
        run,
      )
    })
    return full
  }
  #evidence(r: Row): Evidence & { stale: boolean } {
    return {
      id: r.id,
      project: r.project,
      subject: r.subject,
      kind: r.kind,
      commit: r.commit_id,
      pass: !!r.pass,
      ts: r.ts,
      summary: r.summary,
      data: JSON.parse(r.data),
      artifacts: JSON.parse(r.artifacts),
      stale: !!r.stale,
    }
  }
  latestEvidence(project: string, kind: Evidence['kind'], subject: string) {
    const r = this.get(
      'SELECT * FROM evidence WHERE project=? AND kind=? AND subject=? ORDER BY ts DESC, rowid DESC LIMIT 1',
      project,
      kind,
      subject,
    )
    return r ? this.#evidence(r) : null
  }
  evidenceFor(project: string, subject?: string, limit = 200) {
    const rows = subject
      ? this.all('SELECT * FROM evidence WHERE project=? AND subject=? ORDER BY ts DESC, rowid DESC LIMIT ?', project, subject, limit)
      : this.all('SELECT * FROM evidence WHERE project=? ORDER BY ts DESC, rowid DESC LIMIT ?', project, limit)
    return rows.map((r) => this.#evidence(r))
  }
  claimState(project: string, claim: string): ClaimState {
    const e = this.latestEvidence(project, 'claim', claim)
    return !e ? 'unproven' : !e.pass ? 'refuted' : e.stale ? 'stale' : 'proven'
  }

  /** The newest commit that passed, even if the code has changed since. */
  lastPassed(project: string, kind: Evidence['kind'], subject: string): string | null {
    return (
      this.get(
        'SELECT commit_id c FROM evidence WHERE project=? AND kind=? AND subject=? AND pass=1 ORDER BY ts DESC LIMIT 1',
        project,
        kind,
        subject,
      )?.c ?? null
    )
  }
  /**
   * Any change to behaviour expires every proof. Guessing which claims a file affects would be
   * cheaper and sometimes wrong, and a wrong "proven" costs more than running the checks again.
   */
  expireProof(project: string, changed: string[], reason: string, actor = 'factory'): string[] {
    return this.tx(() => {
      changed = changed.filter(isBehaviour)
      if (!changed.length) return []
      this.run("UPDATE evidence SET stale=1 WHERE project=? AND kind='gate'", project)
      const expired = this.nodes(project, 'claim')
        .filter((c) => c.status === 'active' && this.claimState(project, c.id) === 'proven')
        .map((c) => c.id)
      for (const c of expired) this.run('UPDATE evidence SET stale=1 WHERE project=? AND kind=? AND subject=?', project, 'claim', c)
      if (expired.length) this.emit(project, 'proof.expired', { claims: expired, files: changed.slice(0, 50), reason }, actor)
      return expired
    })
  }
  expireClaim(project: string, claim: string, reason: string) {
    if (this.run("UPDATE evidence SET stale=1 WHERE project=? AND kind='claim' AND subject=? AND stale=0", project, claim).changes)
      this.emit(project, 'proof.expired', { claims: [claim], files: [], reason })
  }
  /** The same numbers as `productMap`, without loading every claim. */
  counts(project: string): Record<ClaimState, number> {
    const n: Record<ClaimState, number> = { unproven: 0, proven: 0, stale: 0, refuted: 0 }
    for (const r of this.all(
      `SELECT v, COUNT(*) n FROM (SELECT (SELECT CASE WHEN pass=0 THEN 'refuted' WHEN stale=1 THEN 'stale' ELSE 'proven' END FROM evidence WHERE project=c.project AND kind='claim' AND subject=c.id ORDER BY ts DESC, rowid DESC LIMIT 1) v
      FROM nodes k JOIN edges e ON e.project=k.project AND e.src=k.id AND e.rel='has-claim' JOIN nodes c ON c.project=e.project AND c.id=e.dst WHERE k.project=? AND k.kind='capability' AND k.status='active' AND c.status='active') GROUP BY v`,
      project,
    ))
      n[(r.v ?? 'unproven') as ClaimState] = r.n
    return n
  }
  productMap(project: string): ProductMap {
    const counts: Record<ClaimState, number> = { unproven: 0, proven: 0, stale: 0, refuted: 0 }
    const capabilities = this.nodes(project, 'capability')
      .filter((c) => c.status === 'active')
      .map((cap) => ({
        ...cap,
        claims: this.out(project, cap.id, 'has-claim').flatMap((id) => {
          const n = this.node(project, id)
          if (!n || n.status !== 'active') return []
          const e = this.latestEvidence(project, 'claim', id),
            state: ClaimState = !e ? 'unproven' : !e.pass ? 'refuted' : e.stale ? 'stale' : 'proven'
          counts[state]++
          return [{ ...n, state, evidence: e }]
        }),
      }))
    return { capabilities, counts }
  }

  // ---- agent sessions
  startSession(s: {
    project: string
    run: string | null
    step: string | null
    role: Role
    model: string
    /** The agent whose request this one answers. */ parent?: string | null
    /** Under which its provider keeps what was said, so that it can go on after an interruption. */ conversation?: string
    /** Why this model, and this effort. */ why?: string
  }): string {
    const id = randomUUID()
    this.tx(() => {
      this.run(
        'INSERT INTO sessions(id,project,run,step,role,model,status,started,parent,conversation) VALUES(?,?,?,?,?,?,?,?,?,?)',
        id,
        s.project,
        s.run,
        s.step,
        s.role,
        s.model,
        'running',
        Date.now(),
        s.parent ?? null,
        s.conversation ?? null,
      )
      this.emit(
        s.project,
        'agent.started',
        { session: id, role: s.role, model: s.model, step: s.step, parent: s.parent ?? null, ...(s.why ? { why: s.why } : {}) },
        s.role,
        s.run,
      )
    })
    return id
  }
  /** The conversation of an agent that was cut off at this very work: by a limit, a pause or a restart, not by failing at it. */
  cutOff(run: string, step: string, role: Role, model: string): { id: string; paid: number } | null {
    const x = this.get(
      'SELECT status, model, conversation FROM sessions WHERE run=? AND step=? AND role=? ORDER BY started DESC, rowid DESC LIMIT 1',
      run,
      step,
      role,
    )
    if (!x?.conversation || x.status === 'done' || !sameModel(x.model, model)) return null
    return {
      id: x.conversation,
      paid: Number(this.get('SELECT coalesce(sum(cost),0) n FROM sessions WHERE conversation=?', x.conversation)!.n),
    }
  }
  /** The conversation in which this was done last, if it was kept. */
  leftBy(run: string, role: Role, model: string): { id: string; paid: number } | null {
    const x = this.get(
      "SELECT status, model, conversation FROM sessions WHERE run=? AND role=? AND status='done' ORDER BY started DESC, rowid DESC LIMIT 1",
      run,
      role,
    )
    return x?.conversation && sameModel(x.model, model)
      ? {
          id: x.conversation,
          paid: Number(this.get('SELECT coalesce(sum(cost),0) n FROM sessions WHERE conversation=?', x.conversation)!.n),
        }
      : null
  }
  endSession(
    id: string,
    r: {
      ok: boolean
      /** It can go on later where it stopped. */ later?: boolean
      inputTokens: number
      outputTokens: number
      costUsd: number
      summary: string
    },
  ) {
    this.tx(() => {
      this.run(
        'UPDATE sessions SET status=?,ended=?,input_tokens=?,output_tokens=?,cost=?,summary=?,conversation=CASE WHEN ? THEN conversation END WHERE id=?',
        r.ok ? 'done' : 'failed',
        Date.now(),
        r.inputTokens,
        r.outputTokens,
        r.costUsd,
        r.summary.slice(0, 2000),
        +!!r.later,
        id,
      )
      const s = this.get('SELECT * FROM sessions WHERE id=?', id)!
      this.emit(
        s.project,
        r.ok ? 'agent.finished' : 'agent.failed',
        { session: id, role: s.role, costUsd: r.costUsd, summary: r.summary.slice(0, 300) },
        s.role,
        s.run,
      )
    })
  }
  sessions(project: string, run?: string): AgentSession[] {
    const rows = run
      ? this.all('SELECT * FROM sessions WHERE project=? AND run=? ORDER BY started DESC', project, run)
      : this.all('SELECT * FROM sessions WHERE project=? ORDER BY started DESC LIMIT 200', project)
    return rows.map((r) => ({
      id: r.id,
      project: r.project,
      run: r.run,
      step: r.step,
      parent: r.parent,
      role: r.role,
      model: r.model,
      status: r.status,
      started: r.started,
      ended: r.ended,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: r.cost,
      summary: r.summary,
    }))
  }

  // ---- settings
  setting<T>(key: string, fallback: T): T {
    const r = this.get('SELECT value FROM settings WHERE key=?', key)
    return r ? JSON.parse(r.value) : fallback
  }
  setSetting(key: string, value: unknown) {
    this.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value))
  }
}
