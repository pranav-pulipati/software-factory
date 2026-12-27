import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { clear } from '../sandbox/confine.ts'
import { join } from 'node:path'
import { type Evidence, type ReelStep, type ReleaseData, type Runtime, type Shown, type Was, type Guide } from '../kernel/types.ts'
import { all, type StepInfo } from '../engine/engine.ts'
import type { Tool } from '../agents/provider.ts'
import { obj, str } from '../agents/schema.ts'
import { sh } from '../sandbox/sandbox.ts'
import * as C from './contracts.ts'
import { safeName } from './git.ts'
import { HARNESS_GUIDE, systemFor } from './roles.ts'
import { outgrown, runsAlone, sideBySide, buildCommit, harness, hash, pruneBuilds, type Build, type Shot } from './verify.ts'
import { correct, objection, Objections } from './objections.ts'
import { Part } from './place.ts'
import { forChecking } from './recall.ts'
import { fold, readable, unfold } from './shared.ts'

interface CheckData {
  source: string
  hash: string
  statement: string
  revision: number
}
interface Author {
  /** Whether it wrote the check of this claim and has not been asked about it yet. */
  knows(claim: string): boolean
  answer(
    failed: { id: string; message: string; log: string; answers?: string; before?: number }[],
    dir: string,
    runtime: Runtime,
    info: StepInfo,
  ): Promise<{ mended: Map<string, string>; product: Map<string, string> }>
  end(): void
}

/** Opens a finding that is about a check and not about the work. */
export const CONTESTED = 'A check could not be put right yet. An independent judge says that the check is wrong, not your work.'
/** The hidden checks: writing them, trying them against a build, and settling who is wrong when one fails. */
export class Checks extends Part {
  /** Whoever wrote the checks of a run, still there to answer for them. After a restart nobody is, and the referee decides alone. */
  author = new Map<string, Author>()
  readonly objections = new Objections()
  unchecked(p: string) {
    return this.store
      .nodes(p, 'claim')
      .filter((n) => n.status === 'active' && this.checkFor(p, n)?.data.statement !== n.title)
      .map((n) => n.id)
  }
  checkFor(p: string, claim: { id: string }) {
    return this.store.node<CheckData>(p, `check:${claim.id}`)
  }
  /** Why a check proves nothing, or null. */
  async vacuous(p: string, cwd: string, runtime: Runtime, source: string, info: StepInfo): Promise<string | null> {
    const r = await harness(cwd, { mode: 'check', runtime, nullProduct: true, source }, this.dir(p, 'evidence'), info.signal)
    if (r.screenshot) rmSync(this.dir(p, 'evidence', r.screenshot), { force: true })
    if (r.pass) return 'it passes against the null product, so it proves nothing'
    if (
      /SyntaxError|ReferenceError|Cannot find (module|package)|no default export|is not a function/.test(r.message + (r.stack ?? '')) &&
      r.failed !== 'assertion'
    )
      return `it is broken: ${r.message}`
    return r.failed === 'timeout' || r.failed === 'crash' ? `it did not finish: ${r.message}` : null
  }
  /** How a new check fares against the version before the change, which shows whether its setup works. */
  async againstReleased(released: { dir: string; runtime: Runtime }, source: string, out: string, info: StepInfo) {
    const now = await harness(released.dir, { mode: 'check', runtime: released.runtime, previous: released, source }, out, info.signal)
    return `Against the current version, which lacks what is new, ${now.pass ? 'it passes. Either that version keeps this promise already, or the check does not try what is new.' : `it stops with:\n${now.message}${now.stack ? `\n${now.stack}` : ''}`}`
  }
  saveChecks(p: string, checks: Record<string, string>, run: string) {
    for (const [id, source] of Object.entries(checks)) {
      const n = this.store.node(p, id)
      if (n?.status !== 'active') continue
      this.store.putNode(
        p,
        {
          id: `check:${id}`,
          kind: 'check',
          title: `Check for ${id}`,
          status: 'ready',
          data: { source, hash: hash(source), statement: n.title, revision: (this.checkFor(p, { id })?.data.revision ?? 0) + 1 },
        },
        'qa',
        run,
      )
      this.store.link(p, `check:${id}`, 'checks', id)
    }
  }
  /** QA writes checks from the specification. Each must fail against the null product before it counts. */
  async writeChecks(
    p: string,
    info: StepInfo,
    claims: string[],
    faults: Record<string, string> = {},
    accept?: (id: string, source: string) => Promise<string | null>,
  ) {
    const b = this.blueprint(p)!,
      cwd = this.dir(p, 'agents', `qa-${safeName(info.key)}-${hash(claims.join())}`)
    clear(cwd)
    mkdirSync(join(cwd, 'checks'), { recursive: true })
    const asked = new Map(
        claims.map((id) => [id, { statement: this.store.node(p, id)!.title, revision: this.checkFor(p, { id })?.data.revision ?? 0 }]),
      ),
      saved: string[] = []
    writeFileSync(join(cwd, 'HARNESS.md'), HARNESS_GUIDE)
    writeFileSync(
      join(cwd, 'SPECIFICATION.md'),
      `# ${b.name}\n${b.summary}\n\nSurface: ${b.runtime.surface}\n\n# What the owner asked for, in their own words\n${this.store.project(p)!.idea}${this.store
        .nodes<{ request: string }>(p, 'change')
        .map((x) => `\n\n${x.data.request}`)
        .join('')}\n\n# Contract\n${b.contract}\n\n# All claims\n${b.capabilities
        .flatMap((x) => x.claims)
        .map((x) => `- ${x.id}: ${x.statement}`)
        .join('\n')}\n`,
    )
    const back = unfold(
      Object.fromEntries(
        claims.flatMap((id) => {
          const old = this.checkFor(p, { id })
          return old && faults[id] ? [[id, old.data.source]] : []
        }),
      ),
    )
    for (const [f, text] of Object.entries(back)) writeFileSync(join(cwd, 'checks', f), text)
    // As it goes on record: with the setup it shares with others folded into it.
    const file = (id: string) => join(cwd, 'checks', `${id}.mjs`),
      whole = (id: string) =>
        fold(readFileSync(file(id), 'utf8'), (f) =>
          existsSync(join(cwd, 'checks', f)) ? readFileSync(join(cwd, 'checks', f), 'utf8') : null,
        ),
      released = this.before(p, null)
    const trial = async (id: string): Promise<string | null> => {
      if (!existsSync(file(id))) return 'the file does not exist'
      const source = whole(id)
      return (await this.vacuous(p, cwd, b.runtime, source, info)) ?? (accept ? accept(id, source) : null)
    }
    const tool: Tool = {
      name: 'try_check',
      description: 'Run one check against the null product. It should fail there, for the right reason.',
      input: obj({ claim: str('claim id') }),
      run: async (a) => {
        if (!claims.includes(a.claim)) throw new Error('unknown claim')
        const src = existsSync(file(a.claim)) ? whole(a.claim) : ''
        const problem = await trial(a.claim)
        if (problem) return { text: `Not acceptable: ${problem}` }
        return {
          text: `Loads, and fails against the null product.${released ? `\n\n${await this.againstReleased(released, src, cwd, info)}` : ''}`,
        }
      },
    }
    const known = forChecking(this.store, p, claims.map((id) => asked.get(id)!.statement).join('\n'))
    let todo = claims,
      why = Object.entries(faults)
        .map(([k, v]) => `- ${k}: ${v}`)
        .join('\n')
    for (let round = 1; round <= 3; round++) {
      await this.workforce.run({
        project: p,
        role: 'qa',
        info,
        cwd,
        files: 'write',
        tools: [tool],
        schema: C.CHECKS,
        facts: { promises: todo.length, refused: round - 1 },
        system: systemFor('qa'),
        prompt: `Read SPECIFICATION.md and HARNESS.md, then write one check for each of these claims:\n${todo.map((id) => `- ${id}: ${asked.get(id)!.statement}`).join('\n')}${why ? `\n\nThese existing checks were found to be at fault. Correct them; do not weaken what they prove about the claim.${Object.keys(back).some((f) => f.startsWith('setup')) ? ' What several of them take from a setup file is put right there, once.' : ''}\n${why}` : ''}${known && `\n\n${known}`}`,
      })
      const problems = new Map<string, string>()
      // A check that was found wrong and comes back as it was is not corrected. A stronger model looks at it once more; if that keeps it too, it is kept.
      if (round === 1 && !accept)
        for (const id of todo)
          if (faults[id] && existsSync(file(id)) && hash(whole(id)) === this.checkFor(p, { id })?.data.hash)
            problems.set(id, `It came back unchanged. What is wrong with it: ${faults[id]}`)
      const queue = todo.filter((id) => !problems.has(id))
      await all(
        Array.from({ length: 3 }, async () => {
          for (let id = queue.shift(); id; id = queue.shift()) {
            const x = await trial(id)
            if (x) problems.set(id, x)
          }
        }),
      )
      for (const id of todo)
        if (!problems.has(id)) {
          const source = whole(id),
            old = this.checkFor(p, { id }),
            was = asked.get(id)!
          // The claim was reworded, or its check replaced, while this one was written: it answers a question nobody asks any more.
          if (this.store.node(p, id)!.title !== was.statement || (accept && (old?.data.revision ?? 0) !== was.revision)) continue
          this.store.putNode(
            p,
            {
              id: `check:${id}`,
              kind: 'check',
              title: `Check for ${id}`,
              status: 'ready',
              data: { source, hash: hash(source), statement: was.statement, revision: (old?.data.revision ?? 0) + 1 },
            },
            'qa',
            info.run,
          )
          saved.push(id)
          this.store.link(p, `check:${id}`, 'checks', id)
        }
      todo = [...problems.keys()]
      why = [...problems].map(([k, v]) => `- ${k}: ${v}`).join('\n')
      if (!todo.length) {
        clear(cwd)
        return saved
      }
    }
    if (accept) return saved // the old checks stay
    throw new Error(`QA could not write a sound check for: ${why}`)
  }
  buildFailure(b: Build) {
    const f = b.stages.find((x) => x.code)!
    return `From a clean checkout, \`${f.command}\` (${f.name}) exited with ${f.code}:\n${f.output.slice(-4000)}${f.unsteady ? `\n\nThese tests fail at times, or without your change too. Leave them alone:\n${f.unsteady}` : ''}`
  }
  /** The newest release that is not this commit, for checks that upgrade from it. */
  before(p: string, sha: string | null) {
    const r = this.store
      .nodes<ReleaseData>(p, 'release')
      .filter((x) => (x.status === 'live' || x.status === 'previous') && x.data.commit !== sha && !!x.data.dir && existsSync(x.data.dir))
      .sort((a, b) => b.data.version - a.data.version)[0]
    return r?.data.dir && r.data.runtime ? { dir: r.data.dir, runtime: r.data.runtime, commit: r.data.commit } : undefined
  }
  async buildAt(p: string, sha: string, runtime: Runtime, info: StepInfo, built?: (dir: string) => void, before?: string) {
    pruneBuilds(
      this.dir(p, 'builds'),
      this.store
        .nodes<ReleaseData>(p, 'release')
        .filter((r) => r.status === 'live' || r.status === 'previous')
        .map((r) => r.data.commit),
    )
    return buildCommit(this.repo(p), sha, runtime, this.dir(p, 'builds'), this.dir(p, 'cache-verified'), info.signal, built, before)
  }
  /** Records what held. Proof belongs to a wording: a claim reworded since is not proven by a check of the old one. */
  prove(p: string, passed: Omit<Evidence, 'id' | 'ts'>[], run: string) {
    for (const e of passed)
      if (this.store.node(p, e.subject)?.title === e.data.statement) this.store.addEvidence({ ...e, kind: 'claim' }, run)
    this.#tidyRecordings(p)
  }
  /** A recording is many pictures. The newest one of every claim is kept; what no newest run refers to goes, unless a check may still be writing it. */
  #tidyRecordings(p: string) {
    const dir = this.dir(p, 'evidence'),
      keep = new Set<string>()
    for (const c of this.store.nodes(p, 'claim'))
      for (const s of (this.store.evidenceFor(p, c.id, 1)[0]?.data.reel ?? []) as ReelStep[]) if (s.frame) keep.add(s.frame)
    for (const c of this.store.nodes<{ was?: Was }>(p, 'change'))
      for (const x of Object.values(c.data.was?.claims ?? {})) if (x.frame) keep.add(x.frame)
    for (const c of this.store.nodes<{ shown?: Shown }>(p, 'change'))
      for (const x of c.data.shown ? [c.data.shown.before, c.data.shown.after] : []) if (x.frame) keep.add(x.frame)
    for (const t of this.store.setting<Guide | null>(`guide:${p}`, null)?.tours ?? [])
      for (const x of [t.begin, t.end]) if (x.step.frame) keep.add(x.step.frame)
    if (existsSync(dir))
      for (const f of readdirSync(dir))
        if (f.endsWith('.jpg') && !keep.has(f) && Date.now() - statSync(join(dir, f)).mtimeMs > 3600e3)
          rmSync(join(dir, f), { force: true })
  }
  /** Runs checks; sends disputed failures to the referee; returns behaviour the builder must fix. */
  async runClaims(
    p: string,
    info: StepInfo,
    sha: string,
    dir: string,
    claims: string[],
    kind: Evidence['kind'],
    referee = true,
    /** Its result is of no use any more: whoever made the work has handed in a newer one. */ old?: AbortSignal,
    /** The code before this work, in a repository where others commit too, and the claims that this work is about. */
    before?: { sha: string; own: string[] },
  ) {
    const now = old ? AbortSignal.any([info.signal, old]) : info.signal
    let b = this.blueprint(p)!
    const previous = this.before(p, sha),
      passed: Omit<Evidence, 'id' | 'ts'>[] = [],
      failures: string[] = [],
      failed: string[] = [],
      examined = new Set<string>()
    let contract: Promise<string> | undefined
    const execute = async (ids: string[]) => {
      const bad: { id: string; message: string; log: string; answers?: string; before?: number }[] = [],
        twice: string[] = []
      // The longest go first, so that no long one is left running by itself at the end.
      const took = new Map(ids.map((id) => [id, Number(this.store.evidenceFor(p, id, 1)[0]?.data.ms ?? 0)])),
        queue = [...ids].sort((x, y) => took.get(y)! - took.get(x)!)
      const attempt = async (id: string, repeat: boolean, said?: string): Promise<void> => {
        const check = this.checkFor(p, { id })
        if (!check) {
          bad.push({ id, message: 'There is no check for this claim', log: '' })
          return
        }
        if (old?.aborted) return
        const r = await harness(
            dir,
            {
              mode: 'check',
              runtime: b.runtime,
              previous,
              source: check.data.source,
              record: !runsAlone(check.data.source),
              ...(b.runtime.surface === 'web' && !repeat ? { examined: [...examined] } : {}),
            },
            this.dir(p, 'evidence'),
            now,
            repeat,
          ),
          flaky = (repeat || said !== undefined) && r.pass
        for (const x of r.data.around?.pages ?? []) examined.add(x)
        // No model is needed to see that the product only says more than it used to, and was asked to.
        if (r.more && previous && this.store.evidenceFor(p, id, 20).some((e) => e.pass && e.data.check === check.data.hash)) {
          const source = outgrown(
            check.data.source,
            r,
            await (contract ??= this.repo(p)
              .read(previous.commit, 'docs/ARCHITECTURE.md')
              .catch(() => b.contract)),
            b.contract,
          )
          if (source) {
            this.saveChecks(p, { [id]: source }, info.run)
            this.store.emit(
              p,
              'referee.verdict',
              {
                claim: id,
                fault: 'check',
                reason: `It wanted exactly the fields there were before. The contract has a new one now: ${r.more.fields.join(', ')}`,
              },
              'factory',
              info.run,
            )
            return attempt(id, repeat)
          }
        }
        // A repeat tells a flaky check from a real failure, and is recorded either way. What fails twice at once and in the same words has failed.
        // Whatever waited for something may only have been too slow here: it gets its last try with nothing beside it, once the others are done.
        if (!r.pass && !repeat) {
          const plain = r.failed === 'assertion' && r.ms! < 5000 && !runsAlone(check.data.source)
          if (plain && said === undefined) return attempt(id, false, r.message)
          if (!plain || said !== r.message) {
            twice.push(id)
            return
          }
        }
        const e = {
          project: p,
          subject: id,
          commit: sha,
          pass: r.pass,
          summary: r.pass ? 'Held when tried' : r.message.split('\n')[0]!.slice(0, 300),
          artifacts: r.screenshot ? [r.screenshot] : [],
          data: {
            statement: check.data.statement,
            check: check.data.hash,
            revision: check.data.revision,
            message: r.message,
            failed: r.failed,
            notes: r.notes,
            pageErrors: r.pageErrors,
            productLog: r.productLog,
            flaky,
            ms: r.ms,
            reel: r.reel ?? [],
            ...(r.data.around ? { around: r.data.around } : {}),
          },
        }
        // The same check, failing in the same words on other versions of the work.
        const before = r.pass
          ? 0
          : new Set(
              this.store
                .evidenceFor(p, id, 40)
                .filter((x) => !x.pass && x.commit !== sha && x.data.check === check.data.hash && x.data.message === r.message)
                .map((x) => x.commit),
            ).size
        if (r.pass) passed.push({ ...e, kind })
        else {
          if (this.store.node(p, id)?.title === check.data.statement) this.store.addEvidence({ ...e, kind }, info.run)
          bad.push({
            id,
            message: `${r.message}${r.stack ? `\n${r.stack}` : ''}`,
            log: [...r.pageErrors, r.productLog].join('\n').slice(-1500),
            answers: Array.isArray(r.answers) ? r.answers.map(String).join('\n\n').slice(-4000) : '',
            before,
          })
        }
      }
      await all(
        Array.from({ length: Math.min(sideBySide(b.runtime.surface === 'web'), ids.length) }, async () => {
          for (let id = queue.shift(); id; id = queue.shift()) await attempt(id, false)
        }),
      )
      for (const id of twice) await attempt(id, true)
      return bad
    }
    // What did not hold before this work either is not its fault. The same check on the code from before says so; no model is needed.
    const wasSo = async (ids: string[]): Promise<Set<string>> => {
      const doubt = ids.filter((id) => before && !before.own.includes(id) && this.store.claimState(p, id) === 'stale'),
        out = new Set<string>()
      if (!before || !doubt.length) return out
      const ready = Promise.withResolvers<string | null>()
      this.buildAt(p, before.sha, b.runtime, { ...info, signal: now }, ready.resolve).then(
        () => ready.resolve(null),
        () => ready.resolve(null),
      )
      const at = await ready.promise
      if (!at) return out
      for (const id of doubt) {
        const check = this.checkFor(p, { id })!,
          job = { mode: 'check' as const, runtime: b.runtime, previous: this.before(p, before.sha), source: check.data.source }
        let r = await harness(at, job, this.dir(p, 'evidence'), now)
        // Slow is not broken: whoever failed gets a second try, as the work itself does.
        if (!r.pass) r = await harness(at, job, this.dir(p, 'evidence'), now, true)
        if (r.pass || now.aborted) continue
        out.add(id)
        if (this.store.node(p, id)?.title === check.data.statement)
          this.store.addEvidence(
            {
              project: p,
              subject: id,
              kind: 'claim',
              commit: before.sha,
              pass: false,
              summary: r.message.split('\n')[0]!.slice(0, 300),
              artifacts: [],
              data: {
                statement: check.data.statement,
                check: check.data.hash,
                revision: check.data.revision,
                message: r.message,
                failed: r.failed,
              },
            },
            info.run,
          )
      }
      this.place.undone(p, [...out], before.sha, info.run)
      return out
    }
    const judge = async (bad: { id: string; message: string; log: string; answers?: string; before?: number }[]) => {
      if (old?.aborted || !bad.length) return
      const so = await wasSo(bad.map((x) => x.id))
      bad = bad.filter((x) => !so.has(x.id))
      const blamed = new Map<string, string>()
      // First whoever wrote a check says what is wrong, knowing why it was written so. What fails after that goes to the referee.
      const author = referee ? this.author.get(info.run) : undefined,
        own = bad.filter((x) => author?.knows(x.id) && !this.objections.of(p, x.id))
      if (own.length) {
        const said = await author!.answer(own, dir, b.runtime, info).catch((e) => {
          if (info.signal.aborted) throw e
          return null
        })
        if (said) {
          const verdict = (claim: string, fault: string, reason: string) =>
            this.store.emit(p, 'referee.verdict', { claim, fault, reason }, 'qa', info.run)
          for (const [id, seen] of said.product) {
            verdict(id, 'product', seen)
            failed.push(id)
            failures.push(`Claim: ${this.store.node(p, id)!.title}\nObserved: ${seen}`)
          }
          const mended = [...said.mended].filter(([id]) => !said.product.has(id))
          for (const [id] of mended) verdict(id, 'check', 'Its author corrected it')
          this.saveChecks(p, Object.fromEntries(mended), info.run)
          bad = [
            ...bad.filter((x) => !said.product.has(x.id) && !said.mended.has(x.id)),
            ...(mended.length ? await execute(mended.map(([id]) => id)) : []),
          ]
        }
      }
      for (let round = 1; referee && bad.length && round <= 2; round++) {
        const shown = readable(),
          v = await this.workforce.run({
            project: p,
            role: 'referee',
            info,
            cwd: this.dir(p, 'evidence'),
            files: 'none',
            schema: C.VERDICTS,
            system: systemFor('referee'),
            prompt: `# Contract\n${b.contract}\n\n# Runtime\n${JSON.stringify(b.runtime)}\n\n# How checks work\n${HARNESS_GUIDE}\n\n# Failures\n${bad.map((x) => `## ${x.id}\nClaim: ${this.store.node(p, x.id)!.title}\nCheck:\n\`\`\`js\n${shown(this.checkFor(p, x)?.data.source ?? '')}\n\`\`\`\nObserved:\n${x.message}\n${x.answers ? `What the product answered last, as it was sent:\n${x.answers}\n` : ''}${x.before ? `This check failed in the same words on ${x.before} earlier ${x.before === 1 ? 'version' : 'versions'} of the work. Something that no attempt changes is often in the check or in how it reads the answer: where you cannot exclude that from what is shown here, the verdict is check, and say how it can be tried another way.\n` : ''}${objection(this.objections.of(p, x.id))}Product log:\n${x.log || '(empty)'}`).join('\n\n')}\n\nGive one verdict per failure.`,
            review: (o) =>
              bad.flatMap((x) => {
                const d = o.verdicts.find((y: any) => y.claim === x.id)
                if (!d) return [`no verdict for ${x.id}`]
                if (d.fault !== 'outdated') return []
                return this.objections.of(p, x.id)
                  ? correct(b, d.corrections ?? []).problems
                  : [`${x.id}: no file of the repository was shown to you, so the contract stands`]
              }),
          })
        const wrong: Record<string, string> = {}
        for (const x of bad) {
          const d = v.verdicts.find((y: any) => y.claim === x.id)
          if (d.fault === 'outdated') this.#correct(p, x.id, d, info.run)
          this.objections.settled(p, x.id)
          this.store.emit(p, 'referee.verdict', { claim: x.id, fault: d.fault, reason: d.reason }, 'referee', info.run)
          if (d.fault === 'product') {
            failed.push(x.id)
            failures.push(`Claim: ${this.store.node(p, x.id)!.title}\nObserved: ${d.observation}`)
          } else {
            wrong[x.id] = d.reason
            blamed.set(x.id, d.reason)
            if (d.fault === 'specification')
              this.store.putNode(
                p,
                {
                  id: `clarified-${x.id}`,
                  kind: 'decision',
                  title: `Clarified: ${this.store.node(p, x.id)!.title}`,
                  status: 'made',
                  data: { title: x.id, choice: d.observation, reason: d.reason, alternatives: '' },
                },
                'referee',
                info.run,
              )
          }
        }
        if (!Object.keys(wrong).length) return
        b = this.blueprint(p)!
        await this.writeChecks(p, info, Object.keys(wrong), wrong)
        bad = await execute(Object.keys(wrong))
      }
      // Right work is never bent to a wrong check: whoever built it is told whose fault it is.
      for (const x of bad) {
        failed.push(x.id)
        failures.push(
          blamed.has(x.id)
            ? `${CONTESTED}\nClaim: ${this.store.node(p, x.id)!.title}\nThe judge: ${blamed.get(x.id)}\nObserved: ${x.message.slice(0, 1500)}\nIf your work keeps this promise as the contract has it, leave your work as it is and hand it in again; the check is corrected meanwhile.`
            : `Claim: ${this.store.node(p, x.id)!.title}\nObserved: ${x.message.slice(0, 1500)}`,
        )
      }
    }
    // Checks of speed come last and take long. What the others found is judged meanwhile.
    const last = claims.filter((id) => runsAlone(this.checkFor(p, { id })?.data.source)),
      slow = last.length < claims.length ? execute(last) : null
    slow?.catch(() => {})
    try {
      await judge(await execute(slow ? claims.filter((id) => !last.includes(id)) : claims))
    } finally {
      await slow?.catch(() => {})
    }
    if (slow) await judge(await slow)
    return { passed, failures, failed }
  }
  /** Judged by the owner's last commit: what Factory has added since is no evidence of what the owner meant. */
  objectTool(p: string): Tool[] {
    const base = this.source(p)?.base
    if (!base) return []
    const claims = () => this.store.nodes(p, 'claim').filter((x) => x.status === 'active')
    return [this.objections.tool(p, claims, (file) => this.repo(p).read(this.source(p)?.base ?? base, file))]
  }
  /** The owner's own files showed that a line of the contract is about an older state of their repository. */
  #correct(p: string, claim: string, d: { reason: string; corrections: { find: string; replace: string }[] }, run: string) {
    const b = this.blueprint(p)!,
      { contract, problems } = correct(b, d.corrections)
    // Another verdict of the same round may have put the same passage right already.
    if (problems.length) return
    this.store.tx(() => {
      this.store.putNode(
        p,
        { id: 'blueprint', kind: 'decision', title: b.name, status: 'current', data: { ...b, contract } },
        'referee',
        run,
      )
      this.store.emit(p, 'contract.corrected', { claim, reason: d.reason, corrections: d.corrections }, 'referee', run)
    })
  }
  /** Builds a copy that holds a planted fault. What it writes to the package cache is thrown away. */
  rebuild(p: string, dir: string, runtime: Runtime, info: StepInfo, env?: Record<string, string>) {
    return sh(
      { workspace: dir, mode: 'write', cache: this.dir(p, 'cache-verified'), cacheScratch: true, memoryMb: 4096, ...(env ? { env } : {}) },
      runtime.build,
      { timeoutMs: 300000, signal: info.signal },
    )
  }
  /** Uses a page as a person would, from the start, and tells what is on the screen then. */
  async walk(
    p: string,
    dir: string,
    job: Pick<Parameters<typeof harness>[1], 'runtime' | 'file' | 'width' | 'zoom' | 'acts'>,
    info: StepInfo,
  ) {
    const r = await harness(dir, { ...job, mode: 'walk' }, this.dir(p, 'agents', 'shots'), info.signal)
    if (!r.screenshot || !Array.isArray(r.data.seen)) throw new Error(r.message || 'The page could not be opened')
    const f = this.dir(p, 'agents', 'shots', r.screenshot),
      imagePng = readFileSync(f)
    rmSync(f)
    return {
      imagePng,
      seen: r.data.seen as { name: string; kind: string; value: string; off: boolean; here: boolean; away: string }[],
      stuck: r.data.stuck as { step: number; why: string } | undefined,
      errors: r.pageErrors,
    }
  }
  /** Several pictures of the running product, or of files, in one go. */
  async pictures(p: string, dir: string, runtime: Runtime, shots: Shot[], setup: string | undefined, info: StepInfo) {
    for (const x of shots) if (x.width) x.width = Math.min(2560, Math.max(320, x.width))
    const r = await harness(dir, { mode: 'shot', runtime, shots, setup, timeoutMs: 90_000 }, this.dir(p, 'agents', 'shots'), info.signal)
    if (r.screenshot) rmSync(this.dir(p, 'agents', 'shots', r.screenshot), { force: true })
    if (!r.images?.some((x) => x.png))
      throw new Error(
        `${
          r.images
            ?.map((x) => x.said)
            .filter(Boolean)
            .join('\n') || r.message
        }\n${r.productLog}`,
      )
    return {
      text: [
        ...r.images.map(
          (x, i) =>
            `${i + 1}: ${shots[i]!.file ?? shots[i]!.path}, ${shots[i]!.width ?? 1280} wide${shots[i]!.dark ? ', dark' : ''}${x.png ? '' : ', no picture'}${x.said ? `. ${x.said}` : ''}`,
        ),
        ...[...new Set(r.pageErrors)].map((e) => `Page error: ${e}`),
      ].join('\n'),
      images: r.images.flatMap((x) => (x.png ? [x.png] : [])),
    }
  }
  async shoot(p: string, dir: string, job: Omit<Parameters<typeof harness>[1], 'mode'>, info: StepInfo) {
    if (job.width) job.width = Math.min(2560, Math.max(320, job.width))
    const r = await harness(dir, { ...job, mode: 'shot' }, this.dir(p, 'agents', 'shots'), info.signal)
    if (!r.screenshot) throw new Error(`${r.message}\n${r.productLog}`)
    const f = this.dir(p, 'agents', 'shots', r.screenshot),
      imagePng = readFileSync(f)
    rmSync(f)
    return { text: [r.pass ? 'Screenshot taken.' : r.message, ...r.pageErrors.map((e) => `Page error: ${e}`)].join('\n'), imagePng }
  }
}
