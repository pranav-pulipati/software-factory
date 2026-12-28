import type { FactoryEvent, ProjectView, Role, Run } from '../../src/kernel/types.ts'
import { brief } from '../../src/kernel/text.ts'
import { ROLE, plural, words } from './format.ts'

/** Work that paused because there was no connection, and not because the plan ran out. */
export const isLost = (reason: unknown): boolean => /^No connection/.test(String(reason ?? ''))
/** What paused work waits for. */
export const isLimit = (reason: unknown): boolean => /^Your limit/.test(String(reason ?? ''))
export const waitsFor = (reason: unknown): string =>
  isLost(reason)
    ? 'No connection. It goes on by itself when it is back'
    : isLimit(reason)
      ? `${reason}. Raise it under Account to go on`
      : 'Waiting for the model limit to reset'
export interface Line {
  text: string
  tone: 'plain' | 'good' | 'bad' | 'owner'
  claim?: string
  small?: boolean
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function titles(view: ProjectView): Map<string, string> {
  const m = new Map<string, string>()
  for (const c of view.map.capabilities) {
    m.set(c.id, c.title)
    for (const claim of c.claims) m.set(claim.id, claim.title)
  }
  for (const t of view.tasks) m.set(t.id, t.title)
  return m
}

/** The word the owner knows for what the factory's records call a claim. */
const ours = (t: string) => t.replace(/\bclaim(s|\(s\))?\b/g, (_, s) => (s === 's' ? 'promises' : 'promise'))
const NODE: Record<string, string> = {
  brief: 'brief',
  question: 'question',
  finding: 'research finding',
  capability: 'group of requirements',
  claim: 'requirement',
  task: 'task',
  decision: 'decision',
  design: 'design',
  check: 'check',
  release: 'release',
  incident: 'incident',
  issue: 'issue',
  lesson: 'lesson',
  change: 'change',
}

/** One raw event as a plain sentence, or null when it would only be noise. */
export function sentence(e: FactoryEvent, names: Map<string, string>): Line | null {
  const d = e.data
  const title = str(d['title'])
  const q = (s: string) => (s ? `“${s}”` : '')
  const line = (text: string, tone: Line['tone'] = 'plain', claim?: string): Line => ({ text, tone, ...(claim ? { claim } : {}) })
  /** Something that happened on the way to the news, and is only looked up. */
  const small = (l: Line): Line => ({ ...l, small: true })
  switch (e.type) {
    case 'design.tried':
      return line(
        `People who did not know the product tried the design and got ${Number(d['reached'])} of ${Number(d['goals'])} things done.`,
        d['reached'] === d['goals'] ? 'good' : 'plain',
      )
    case 'project.created':
      return line('You started the project.', 'owner')
    case 'project.updated':
      if (d['paused'] === true) return line('You paused the project.', 'owner')
      if (d['paused'] === false) return line('You resumed the project.', 'owner')
      return line('Project settings changed.')
    case 'evidence.pass':
    case 'evidence.fail': {
      const pass = e.type === 'evidence.pass'
      const subject = str(d['subject'])
      const claim = d['kind'] === 'claim'
      if (d['kind'] === 'attempt')
        return small(
          line(
            `An attempt ${pass ? 'passed' : 'failed'} the test for ${q(names.get(subject) ?? subject)} and was not merged.`,
            'plain',
            subject,
          ),
        )
      if (subject === 'strength')
        return line(`${ours(str(d['summary'])) || 'The tests were tried on injected bugs'}.`, pass ? 'good' : 'plain')
      const what = claim ? q(names.get(subject) ?? subject) : (GATE[subject] ?? words(subject))
      const said = line(
        claim ? (pass ? (names.get(subject) ?? subject) : `Broken: ${what}`) : `${what} ${pass ? 'passed' : 'did not pass'}.`,
        pass ? 'good' : 'bad',
        claim ? subject : undefined,
      )
      return pass && !claim ? small(said) : said
    }
    case 'proof.expired': {
      const n = Array.isArray(d['claims']) ? d['claims'].length : 0
      return line(`Proof expired for ${plural(n, 'requirement')}${str(d['reason']) ? ` (${str(d['reason'])})` : ''}.`, 'bad')
    }
    case 'ask.settled':
      return line(`${str(d['who'])} decided: ${str(d['title'])}`, 'owner')
    case 'run.queued':
      return null
    case 'run.running':
      return line(`${work(d)} started.`)
    case 'run.done':
      return line(`${work(d)} finished.`, 'good')
    case 'run.failed':
      return line(`${work(d)} failed: ${str(d['error'])}`, 'bad')
    case 'run.waiting':
      return line(`${work(d)} is waiting for you.`, 'owner')
    case 'run.parked':
      return line(
        `${work(d)} is paused until ${isLost(d['reason']) ? 'the connection is back' : isLimit(d['reason']) ? 'your spending limit allows more' : 'the model limit resets'}.`,
      )
    case 'run.cancelled':
      return line('A run was cancelled.', 'owner')
    case 'run.retried':
      return line('A failed run was started again.', 'owner')
    case 'run.recovered':
      return small(line('A run was picked up again after a restart.'))
    case 'signal.received':
      return line('Your decision was received.', 'owner')
    case 'step.failed':
      return line(`A step failed (${str(d['key'])}): ${str(d['error'])}`, 'bad')
    case 'step.started':
    case 'step.done':
      return null
    case 'agent.finished':
    case 'agent.failed': {
      const role = ROLE[d['role'] as Role] ?? 'An agent'
      const failed = e.type === 'agent.failed'
      return small(
        line(
          `${role} ${failed ? 'stopped without finishing' : 'finished'}${report(str(d['summary'])) ? `. ${report(str(d['summary']))}` : '.'}`,
        ),
      )
    }
    case 'agent.activity':
      return null
    case 'agent.rejected':
      return small(
        line(
          `${ROLE[d['role'] as Role] ?? 'An agent'} had to redo a result: ${String((d['problems'] as string[] | undefined)?.[0] ?? '')}`,
        ),
      )
    case 'agent.raised':
      return small(line(`${ROLE[d['role'] as Role] ?? 'An agent'} thinks harder from here on. ${str(d['why'])}.`))
    case 'agent.told':
      return line(`You told ${ROLE[d['role'] as Role] ?? 'an agent'}: ${str(d['text'])}`, 'owner')
    case 'code.edited':
      return line(`You changed ${str(d['path'])}.`, 'owner')
    case 'code.synced':
      return line(`Took in ${plural(Array.isArray(d['files']) ? d['files'].length : 0, 'changed file')} from ${str(d['branch'])}.`, 'owner')
    case 'commands.learned':
      return line('Your commits changed how it is built, so the commands were found out again.')
    case 'contract.corrected':
      return line(`Your repository had moved on from what was written down about it, so that was corrected: ${str(d['reason'])}`)
    case 'commands.unknown':
      return line('With your newest commits it does not build or pass its own tests. The change may have to mend that first.', 'bad')
    case 'code.not-synced':
      return line(`Your changes could not be taken in: ${str(d['error'])}`, 'bad')
    case 'change.sent':
      return line(`Delivered to your repository as the branch ${str(d['branch'])}.`, 'good')
    case 'change.refreshed':
      return line(`Brought the branch ${str(d['branch'])} up to date with yours, and tried it again.`, 'good')
    case 'agent.started':
      return null
    case 'lesson.candidate':
      return line(`Learned, for you to approve: ${title}`)
  }
  const [kind = '', status = ''] = e.type.split('.')
  if (kind === 'check') {
    const id = str(d['id']).replace(/^check:/, '')
    return small(line(`A check was written for ${q(names.get(id) ?? id)}`, 'plain', id))
  }
  if (str(d['id']) === 'blueprint') return line(`The plan for ${title} was written.`)
  if (NODE[kind] && title) {
    const l = line(
      `${words(NODE[kind])} ${words(status).toLowerCase()}: ${title}`,
      status === 'failed' || kind === 'incident' ? 'bad' : 'plain',
      kind === 'claim' ? str(d['id']) : undefined,
    )
    return ['claim', 'task', 'finding', 'capability', 'change'].includes(kind) && l.tone !== 'bad' ? small(l) : l
  }
  return small(line(words(e.type)))
}

/** What an agent is doing, for somebody who wants to know what and not how. Its own words when it said something lately. */
export function doing(texts: string[]): string {
  const said = texts.slice(-6).findLast((t) => !/^(Ran|Read|Searched|Wrote|Edited|Could not write|Looked|Took|Tried) /.test(t)),
    last = texts.at(-1) ?? ''
  if (said) return /^Handed in/.test(said) ? 'Waiting for the tests and the reviewer' : plainText(said)
  if (/^(Took a screenshot|Looked at)/.test(last)) return 'Looking at how it turned out'
  if (/^(Read|Searched|Looked)/.test(last)) return 'Reading the code'
  if (/^(Wrote|Edited)/.test(last)) return 'Writing code'
  if (!/^Ran /.test(last)) return plainText(last) || 'Starting'
  if (/\b(npm|pnpm|yarn|pip|uv) (ci|i|install|add|view)\b/.test(last)) return 'Getting the packages it needs'
  if (/\btest\b/.test(last)) return 'Running the tests'
  if (/<<|sed -i|>\s*[\w./-]+\.\w+/.test(last)) return 'Writing code'
  if (/\b(cat|sed -n|grep|ls|head|tail|find|wc|git (log|diff|show|status))\b/.test(last)) return 'Reading the code'
  return 'Trying it out'
}
/** What an agent answered, for reading. Answers meant for the factory are records: only the sentences in them are for people. */
export function answered(summary: string): string[] {
  if (!/^\s*[{[]/.test(summary)) return summary ? [plainText(summary)] : []
  return [...summary.matchAll(/"(?:reason|summary|note|text|behaviour|problem|choice)":\s*("(?:[^"\\]|\\.)*")/g)]
    .slice(0, 8)
    .flatMap((m) => {
      const t = plainText(JSON.parse(m[1]!))
      return t ? [t] : []
    })
}
/** Agents write Markdown. A line of news has no use for its marks. */
export const plainText = (t: string) =>
  typographic(
    t
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
export const typographic = (t: string) =>
  t
    .replace(/(^|[\s(\[])"/g, '$1\u201c')
    .replace(/"/g, '\u201d')
    .replace(/(\w)'(\w)/g, '$1\u2019$2')
/** What an agent said at the end, as news: whole sentences only, and nothing that was written for a machine. */
export function report(t: string): string {
  if (/^\s*[[{]/.test(t)) return ''
  const text = plainText(t)
  if (/[.!?\u201d)]$/.test(text)) return text
  const whole = /^[\s\S]*[.!?](?=\s)/.exec(text)?.[0]
  return whole ?? (text ? `${text}\u2026` : '')
}
const GATE: Record<string, string> = {
  build: 'The build',
  review: 'The senior review',
  security: 'The security review',
  accessibility: 'The accessibility check',
  operability: 'The start and stop check',
  design: 'The comparison with the design',
  audit: 'The dependency audit',
  correctness: 'The requirements together',
}
const WORK: Record<string, string> = {
  create: 'The first version',
  change: 'The change',
  verify: 'Trying every requirement',
  strength: 'Trying the tests on injected bugs',
  discovery: 'Planning',
  import: 'Reading the repository',
  'design-change': 'The design change',
}
const work = (d: Record<string, unknown>) => WORK[str(d['workflow'])] ?? (words(str(d['workflow'])) || 'Work')

/** A piece of work in the owner's words: what they asked for, or what the factory did of its own accord. */
export function workName(r: Run): string {
  if (typeof r.input['request'] === 'string') return typographic(brief(r.input['request']))
  return (
    (
      {
        create: 'The first version',
        import: 'Reading your code',
        strength: 'Trying the tests on injected bugs',
        verify: 'Trying every requirement again',
        release: 'Review and release',
        deploy: 'Putting it on your server',
        design: 'The design',
        'design-try': 'People trying the design',
        exam: 'Comparing models',
        round: 'Looking after what you asked for',
        talk: 'Answering your question',
        look: 'Looking at the design',
      } as Record<string, string>
    )[r.workflow] ?? words(r.workflow)
  )
}
