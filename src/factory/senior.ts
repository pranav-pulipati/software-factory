import type { StepInfo } from '../engine/engine.ts'
import type { Store } from '../kernel/store.ts'
import type { Tool } from '../agents/provider.ts'
import type { Harm, IssueData, StandingRule } from '../kernel/types.ts'
import * as C from './contracts.ts'
import type { Repo } from './git.ts'
import { isTest } from './pack.ts'
import { systemFor } from './roles.ts'
import type { Again, Workforce } from './workforce.ts'

export interface Found {
  title: string
  severity: IssueData['severity']
  detail: string
  file?: string
  source: 'review'
  rule?: string
  /** From work before this. It is asked about, and stops nothing. */ old?: boolean
  /** It worked before this change. */ broke?: boolean
  /** Its reader ran a case and saw it go wrong. */ seen?: boolean
  /** It came in with what was changed since the last look. */ brought?: boolean
}
/** What a change does harm to when it is wrong, where its lines alone do not say so. */
export interface Touches {
  harm: Harm
  file: string
  how: string
}
export interface Work {
  key: string
  sha: string
  /** Where the work began, or null for a whole product. */ base: string | null
  dir: string
  asked: string
  promised: string
  /** Its author says that a mistake here could do harm. */ careful: boolean
  /** A first version, which nobody else reads for security. */ whole?: boolean
  /** How to try it, in a copy of its own (proving.ts). */ tries?: { system: string; tools: Tool[] }
  /** What was there before lies beside it in that copy. */ beside?: boolean
}
const NOISE =
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|uv\.lock|cargo\.lock|go\.sum)$|\.(svg|map|snap|min\.\w+)$|^docs\/(PRODUCT|ARCHITECTURE|RUNBOOK)\.md$|^design\//i

/** A piece of work has four hand-ins (ATTEMPTS in work.ts), and what is left at the last one is the owner's to weigh. */
const BROKE_ROUNDS = 3

/** Added lines that are read with more care, whatever their author thought of them. */
export const SENSITIVE =
  /passw|secret|token|cookie|session|authori[sz]|crypt|\bexec|spawn|child_process|subprocess|innerHTML|dangerouslySet|\beval\b|deseriali|pickle|\badmin|permission|upload|redirect|\bcors\b|\borigin\b/i
const added = (diff: string) =>
  diff
    .split('\n')
    .filter((l) => /^\+(?!\+\+)/.test(l))
    .join('\n')

/**
 * One strong reader for every piece of work. Checks find what is wrong with behaviour somebody thought of; this finds
 * what nobody wrote down, and code that would make the next change harder. It is handed everything it needs, so it reads
 * once instead of exploring. After a fix it reads only what is new since its last look, and answers for its earlier findings.
 */
export class Senior {
  #store: Store
  #workforce: Workforce
  /** What was read last, by piece of work. Losing it only means that everything is read once more. */
  #last = new Map<string, { sha: string; rounds: number; open: Found[]; gone: string[]; touches: Touches[]; summary: string }>()
  /** The reader of a change waits for the correction: it knows the code already, and reads it for a tenth of the price. */
  #waiting = new Map<string, Again>()
  constructor(store: Store, workforce: Workforce) {
    this.#store = store
    this.#workforce = workforce
  }
  forget(p: string, key: string) {
    this.#last.delete(`${p} ${key}`)
    this.#waiting.get(`${p} ${key}`)?.end()
    this.#waiting.delete(`${p} ${key}`)
  }

  /** What is still wrong, and which of it has to be right before the work lands. */
  async read(
    p: string,
    repo: Repo,
    w: Work & {
      /** Not finished yet, so it is not read yet. */ unfinished?: (file: string) => boolean
      /** Its maker still tries it out. This look comes on top of the others and does not count as one. */ early?: boolean
      /** Lesser findings from before that nobody has put right yet. */ before?: Found[]
    },
    info: StepInfo,
  ): Promise<{
    found: Found[]
    stops: Found[]
    /** Which of those from before are put right now. */ gone: string[]
    summary: string
    touches: Touches[]
  }> {
    const key = `${p} ${w.key}`,
      last = this.#last.get(key),
      from = last?.sha ?? w.base,
      rounds = (last?.rounds ?? 0) + (w.early ? 0 : 1)
    const files = (from ? await repo.changed(from, w.sha) : await repo.files(w.sha)).filter((f) => !NOISE.test(f) && !w.unfinished?.(f))
    // Whoever works on a file is the one who can say whether an old finding in it is gone. It never holds up the new work.
    const open = last?.open ?? (w.before ?? []).filter((x) => x.file && files.includes(x.file)).map((x) => ({ ...x, old: true })),
      gone = last?.gone ?? []
    if (from && !files.length)
      return this.#judge(key, w.sha, rounds, open, gone, last?.summary ?? 'Nothing was changed', last?.touches ?? [])
    // Files of ordinary size whole, and otherwise every function that changed, so that nothing has to be looked up to follow it. Tests need less.
    const show = (more: string[], some: string[]) =>
      some.length
        ? repo.main(['diff', '--no-renames', ...more, from!, w.sha, '--', ...some.map((f) => `:(literal)${f}`)])
        : Promise.resolve('')
    const code = files.filter((f) => !isTest(f)),
      tests = files.filter(isTest)
    let diff = ''
    const whole: string[] = [],
      given = new Set<string>()
    // Every file a reader opens is paid for with all it read before. What it is sure to open comes along at the start: files of which a fair part changed.
    if (from && !last) {
      let left = 70_000
      for (const f of (await repo.sizes(w.sha)).filter((x) => code.includes(x.path)).sort((a, b) => a.size - b.size))
        if (f.size <= Math.min(left, 34_000, 6 * (await show(['-U20'], [f.path])).length)) {
          given.add(f.path)
          left -= f.size
        }
    }
    if (from)
      for (const f of code) {
        if (given.has(f)) {
          const text = await repo.read(w.sha, f),
            part = await show([], [f])
          if (/^new file mode/m.test(part.slice(0, 400)) || text.includes('\0')) given.delete(f)
          else whole.push(`<file path="${f}">\n${text}\n</file>`)
          diff += part
          continue
        }
        // Where one function or class is the whole file, all of it would be shown for a line. Then the surroundings have to do.
        const near = await show(['-U20'], [f]),
          all = await show(['-W'], [f])
        diff += all.length > 6000 && all.length > 2 * near.length ? near : all
      }
    if (diff.length > 140_000) diff = await show(['-U8'], code)
    if (from) diff += await show([], tests)
    let room = 240_000
    if (!from)
      for (const f of (await repo.sizes(w.sha))
        .filter((x) => files.includes(x.path))
        .sort((a, b) => Number(isTest(a.path)) - Number(isTest(b.path)) || a.size - b.size)) {
        if (f.size > room) continue
        const text = await repo.read(w.sha, f.path)
        if (text.includes('\0')) continue
        whole.push(`<file path="${f.path}">\n${text}\n</file>`)
        room -= f.size
      }
    const shown = diff.length > 200_000 ? `${diff.slice(0, 200_000)}\n[cut here: read the rest in the files]` : diff
    // A reader who does not know of a ruling asks for the opposite again, and the builder goes back and forth between the two until the work is given up.
    const ruled = new Map(
      this.#store
        .events(p, 0, 2000)
        .filter((e) => e.run === info.run && e.type === 'referee.verdict' && e.data['fault'] === 'product')
        .map((e) => [e.data['claim'], String(e.data['reason'])]),
    )
    const asked = [
      diff && `# ${last ? 'What changed since you last looked' : 'The change'}\n\`\`\`diff\n${shown}\n\`\`\``,
      whole.length && `# ${given.size ? 'Changed files as they are now, whole. Do not open these again' : 'The code'}\n${whole.join('\n')}`,
      open.length &&
        `# Your earlier findings\nAnswer each under \`earlier\`, from the code. If the code now shows that you were wrong, it is resolved too. Do not list them under issues again.\n${open.map((x, n) => `## ${n + 1}: ${x.title}\n${x.detail}`).join('\n')}`,
      ruled.size &&
        `# Decided already\nHidden checks demanded this of the work, and a referee confirmed it from the specification. The work has to follow it. If one of your findings asks for the opposite, it is resolved. Where you still think that the owner would not want it, report that as a new finding of medium severity, and say that it is theirs to decide.\n${[...ruled.values()].map((x) => `- ${x}`).join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n\n')
    const rules = this.#store.setting<StandingRule[]>('lessons', [])
    // What its author says about the work is not handed on: a reader who is told that something was tried looks less closely.
    const there = this.#waiting.get(key)
    // One that is gone, or answers badly, is replaced by a new one that is told everything.
    const known =
      last && there
        ? await there
            .ask(
              'reviewer',
              `${rounds > 1 ? 'The builder handed in again.' : `The work is handed in now.${w.promised ? `\n\n# What it promises\n${w.promised}` : ''}`}\n\n${asked}`,
              info,
            )
            .then(
              (x) => (Array.isArray(x.output?.issues) && Array.isArray(x.output?.earlier) ? x.output : null),
              (e) => {
                if (info.signal.aborted) throw e
                return null
              },
            )
        : null
    const r =
      known ??
      (await this.#workforce.run({
        project: p,
        role: 'reviewer',
        info,
        cwd: w.dir,
        files: 'read',
        schema: w.beside
          ? rules.length
            ? C.REVIEW_BESIDE_BY_RULES
            : C.REVIEW_BESIDE
          : w.tries
            ? rules.length
              ? C.REVIEW_TRIED_BY_RULES
              : C.REVIEW_TRIED
            : rules.length
              ? C.REVIEW_BY_RULES
              : C.REVIEW,
        system: systemFor('reviewer'),
        ...w.tries,
        facts: {
          careful: w.careful || SENSITIVE.test(added(diff)),
          lines: from ? added(diff).split('\n').length : 0,
          whole: w.whole === true || !from,
        },
        prompt: [
          rules.length &&
            `# Rules of the owner\nThey hold for all work. Report every place in this work that breaks one, as medium or worse.\n${rules.map((x, n) => `${n + 1}. ${x.data.text}`).join('\n')}`,
          w.whole &&
            '# Your part here\nThis is a first version, and you are its security reviewer as well: nobody reads it after you. Go through every way in as somebody who means harm: signing in and every other way to prove who one is, also two at the same moment; every right by every route, for people who left and people of another household or team; what is typed and where it ends up; requests that come from other sites; guesses, sizes and numbers that nothing limits.',
          w.early &&
            'Its maker is still trying it out, and you see it again when it is handed in. Report what is wrong with what is there, and not that something is still missing.',
          w.unfinished &&
            'It is still being built. The parts that people see are not finished and not shown; do not report that they are missing.',
          `# What was asked for\n${w.asked}`,
          w.promised && `# What it promises\n${w.promised}`,
          asked,
        ]
          .filter(Boolean)
          .join('\n\n'),
        ...(w.base || w.whole
          ? {
              stay: (again: Again) => {
                this.#waiting.get(key)?.end()
                this.#waiting.set(key, again)
              },
            }
          : {}),
        review: (o) =>
          open.flatMap((x, n) =>
            o.earlier.some((y: any) => y.number === n + 1) ? [] : [`earlier has no answer about finding ${n + 1}: ${x.title}`],
          ),
      }))
    const resolved = open.filter((_, n) => r.earlier.some((y: any) => y.number === n + 1 && y.resolved))
    // A first version has no other security reviewer, and what was seen to go wrong is no matter of opinion: there even small findings are kept for the owner to see.
    return this.#judge(
      key,
      w.sha,
      rounds,
      [
        ...open.filter((x) => !resolved.includes(x)),
        ...r.issues
          .filter((x: any) => w.whole || x.seen || x.severity !== 'low')
          .map(({ rule, ...x }: any): Found => ({
            ...x,
            source: 'review',
            ...(last && x.broke ? { brought: true } : {}),
            ...(rules[rule - 1] ? { rule: rules[rule - 1]!.id } : {}),
          })),
      ],
      [...gone, ...resolved.filter((x) => x.old).map((x) => x.title)],
      r.summary,
      [
        ...(Array.isArray(r.touches) ? (r.touches as Touches[]) : []).filter((x) => files.includes(x.file)),
        ...(last?.touches ?? []),
      ].filter((x, n, all) => all.findIndex((y) => y.harm === x.harm && y.file === x.file) === n),
    )
  }
  #judge(key: string, sha: string, rounds: number, found: Found[], gone: string[], summary: string, touches: Touches[]) {
    this.#last.set(key, { sha, rounds, open: found, gone, touches, summary })
    // What makes the code worse goes back once. It is no reason to go round in circles. What somebody saw go wrong, and what
    // used to work, goes back until the last hand-in but one: it was found on the second look before, noted, and landed all
    // the same. A small thing that used to work goes back once.
    return {
      found,
      gone,
      summary,
      touches,
      stops: found.filter(
        (x) =>
          !x.old &&
          (x.severity === 'critical' ||
            x.severity === 'high' ||
            (x.severity === 'medium' && rounds <= (x.broke || x.seen ? BROKE_ROUNDS : 1)) ||
            (x.severity === 'low' && !!x.broke && rounds === 1)),
      ),
    }
  }
}
