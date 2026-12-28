import type {
  Ask,
  Blueprint,
  Gate,
  IssueData,
  LessonData,
  ProposalData,
  Question,
  ReleaseData,
  RiskArea,
  Role,
  Run,
  Shown,
  TaskData,
} from '../kernel/types.ts'
import { brief } from '../kernel/text.ts'
import type { Deps } from './views.ts'

const OWN = {
  blueprint: 'What should be different?',
  design: 'What should look or work differently?',
  release: 'Change something first',
  failed: 'What should it do differently?',
  rule: 'Say it in your own words',
}
const AT: Record<RiskArea['harm'], string> = {
  access: 'sign-in and rights',
  stored: 'stored data',
  outside: 'what comes in from outside',
  relied: 'what other programs rely on',
  behaviour: 'how it behaves',
  looks: 'how it looks',
  words: 'tests and text',
}
/** At most so many proposals for rules in a day, or they become noise. */
const PROPOSALS = 3
const DAY = 86_400_000
const BY: Record<Ask['kind'], string> = {
  question: 'The interviewer asks',
  blueprint: 'The architect proposes',
  design: 'The designer proposes',
  release: 'Held back because you wanted to decide',
  failed: 'Work stopped and needs a word from you',
  incident: 'The watch over your products reports',
  proposal: 'Found while looking after what you asked for',
  rule: 'Learned from what reviewers keep finding',
}
/** The work that stands still until this is decided, in the owner's own words. */
const held = (r: Run, idea: string): Ask['holds'] =>
  typeof r.input['request'] === 'string'
    ? { what: 'The change you asked for', words: r.input['request'] }
    : r.workflow === 'create'
      ? { what: 'The first version', words: idea }
      : null
const GATE: Partial<Record<Gate['id'], string>> = {
  design: 'The design',
  review: 'The code',
  security: 'Security',
  accessibility: 'Accessibility',
  operability: 'Starting and stopping',
  build: 'The build',
}
/** What nobody looked at since the last change, and what the tests are known to miss, in whole sentences. */
export function openDoubts(gates: Gate[]): string[] {
  const missed =
    gates.find((g) => g.id === 'strength')?.missed?.filter((m) => !m.what.includes('; the specification leaves this open')).length ?? 0
  return [
    ...gates
      .filter((g) => !g.mandatory && GATE[g.id] && g.state !== 'pass')
      .map((g) => (g.state === 'fail' ? `${GATE[g.id]}: ${g.detail}.` : `${GATE[g.id]} was not looked at since the last change.`)),
    ...(missed
      ? [`${missed === 1 ? 'One injected bug' : `${missed} injected bugs`} went unnoticed by the tests, so a real one could too.`]
      : []),
  ]
}
/** The same in a few words, so that it fits one line beside a recommendation. */
export function shortDoubt(gates: Gate[], flaws: number, untried = 0, known = 0): string {
  const missed =
      gates.find((g) => g.id === 'strength')?.missed?.filter((m) => !m.what.includes('; the specification leaves this open')).length ?? 0,
    unseen = gates.filter((g) => !g.mandatory && GATE[g.id] && g.state === 'not-evaluated').map((g) => GATE[g.id]!.toLowerCase()),
    bad = gates.filter((g) => !g.mandatory && GATE[g.id] && g.state === 'fail').map((g) => GATE[g.id]!.toLowerCase())
  const all = [
    bad.length ? `${bad.join(' and ')} did not pass` : '',
    known ? `${known === 1 ? 'one known fault' : `${known} known faults`} still open` : '',
    untried ? `${untried} untested ${untried === 1 ? 'line' : 'lines'}` : '',
    flaws ? (flaws === 1 ? 'one small design flaw found' : `${flaws} small design flaws found`) : '',
    unseen.length ? `${unseen.join(' and ')} not looked at yet` : '',
    missed ? `${missed === 1 ? 'one injected bug' : `${missed} injected bugs`} went unnoticed` : '',
  ].filter(Boolean)
  return cap(all.join(', and '))
}
/** Why work ended, for whoever has to say how it goes on: what was not met, and what the test saw. */
export function stopped(error: string): { why: string; points: string[]; tried: number } {
  const [head = '', ...rest] = error.split('\n'),
    text = rest.join('\n'),
    tried = Number(/ was rejected (\d+) times\./.exec(head)?.[1] ?? 0)
  const found = [...text.matchAll(/^Claim: (.+)\n(?:The judge: .+\n)?Observed: (.+)$/gm)].map((m) => ({
    what: m[1]!.trim().replace(/\.$/, ''),
    saw: m[2]!.trim().slice(0, 240),
  }))
  if (!found.length)
    return {
      why: tried ? `It was handed in ${tried} times and sent back each time. This is what was found last.` : head.slice(0, 400),
      points: rest
        .map((x) => x.replace(/^[-*]\s*/, '').trim())
        .filter(Boolean)
        .slice(0, 5),
      tried,
    }
  const n = found.length
  return {
    why: `${tried ? `It was handed in ${tried} times and sent back each time. In the last test, ` : 'In the last test, '}${n === 1 ? 'this requirement was not met.' : `these ${n} requirements were not met.`}`,
    points: found.slice(0, 5).map((f) => `${f.what}. The test saw: ${f.saw}`),
    tried,
  }
}
/** What such work took here before, for each kind of agent it needs one after the other. Nothing is said until there is enough to go by. */
function usual(s: Deps['store'], ...steps: Role[][]): string {
  let seconds = 0,
    usd = 0
  for (const roles of steps) {
    const all = s.all(
        `SELECT (ended-started)/1000.0 s, cost c FROM sessions WHERE status='done' AND ended IS NOT NULL AND role IN (${roles.map(() => '?').join()})`,
        ...roles,
      ),
      mid = (k: 's' | 'c') => all.map((x) => Number(x[k])).sort((a, b) => a - b)[Math.floor(all.length / 2)]!
    if (all.length < 3) return ''
    seconds += mid('s')
    usd += mid('c')
  }
  return `About ${Math.max(1, Math.round(seconds / 60))} min and $${usd.toFixed(2)}. `
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Everything that waits for the owner, over all products, each ready to be decided where it stands. What holds up work comes first, then what waits longest. */
export function inbox(d: Deps): Ask[] {
  const { store: s, engine } = d,
    out: Ask[] = []
  for (const project of s.projects()) {
    if (project.archived) continue
    const p = project.id,
      runs = engine.runs(p),
      ask = (a: Omit<Ask, 'project' | 'points' | 'own' | 'see' | 'by' | 'holds'> & Partial<Ask>, run?: Run) =>
        out.push({ project: p, points: [], own: null, see: null, by: BY[a.kind], holds: run ? held(run, project.idea) : null, ...a })
    for (const r of runs) {
      if (r.status !== 'waiting') continue
      if (r.waitingFor?.startsWith('answers:'))
        for (const q of s.nodes<Question & { draft?: string }>(p, 'question'))
          if (q.status === 'open' && !q.data.draft)
            ask(
              {
                id: `question:${q.id}`,
                kind: 'question',
                since: r.updated,
                title: q.data.question,
                why: q.data.why,
                choices: q.data.options.map((o, i) => ({ id: o, label: o, ...(q.data.effects?.[i] ? { then: q.data.effects[i] } : {}) })),
                recommended: q.data.recommended,
                ...(q.data.because ? { because: q.data.because } : {}),
                own: 'Your own answer',
              },
              r,
            )
      if (r.waitingFor?.startsWith('blueprint:')) {
        const x = s.node<{ plan?: Blueprint; broken?: string[] }>(p, 'proposal')?.data,
          now = d.factory.blueprint(p),
          plan = x?.plan,
          broken = x?.broken ?? [],
          had = new Set(now?.capabilities.flatMap((c) => c.claims.map((y) => y.statement)))
        ask(
          {
            id: 'blueprint',
            kind: 'blueprint',
            since: r.updated,
            title: broken.length
              ? 'May this change alter what was required before?'
              : now
                ? 'Is this what it has to do?'
                : `Is this what ${plan?.name ?? project.name} should be?`,
            why: broken.length ? 'These requirements would no longer be met, or not as they were written.' : (plan?.summary ?? ''),
            points: broken.length
              ? broken
              : (plan?.capabilities.flatMap((c) => c.claims.filter((y) => !had.has(y.statement)).map((y) => y.statement)) ?? []),
            choices: [
              {
                id: 'yes',
                label: broken.length ? 'Yes, change them' : 'Yes, build it',
                then: broken.length
                  ? 'The old requirements are replaced, and the new ones are tried before anything is released.'
                  : 'Building starts now. It is released once every requirement was tried and is met.',
              },
            ],
            recommended: broken.length ? null : 'yes',
            own: OWN.blueprint,
            see: { view: 'product', at: null, label: 'Read the whole plan' },
          },
          r,
        )
      }
      if (r.waitingFor?.startsWith('release:')) {
        const change = s.node<{ held?: { changes: { id: string; title: string }[]; areas: RiskArea[]; untried?: number } }>(
            p,
            String(r.input['change']),
          ),
          held = change?.data.held
        if (!change || !held) continue
        const live = Math.max(0, ...s.nodes<ReleaseData>(p, 'release').map((x) => x.data.version)),
          fresh = new Set(
            s
              .nodes<TaskData>(p, 'task')
              .filter((t) => held.changes.some((x) => t.id.startsWith(`${x.id}.`)))
              .flatMap((t) => t.data.claims ?? []),
          ).size
        const open = held.areas.filter((a) => a.tried !== null && (a.tried < a.lines || a.missed)),
          gap = open.reduce((n, a) => n + a.lines - a.tried!, 0),
          missed = open.reduce((n, a) => n + a.missed, 0),
          unseen = held.areas.some((a) => a.tried === null && a.harm !== 'looks' && a.harm !== 'words'),
          at = held.areas.map((a) => AT[a.harm]).join(' and '),
          stays = live ? `Version ${live} stays` : 'Nothing is released'
        const gates = d.factory.gates(p),
          of = (w: string) => runs.filter((x) => x.workflow === w),
          busy = (w: string) => of(w).some((x) => ['queued', 'running', 'parked'].includes(x.status)),
          doubts = openDoubts(gates).map((x) =>
            x.startsWith(GATE.design!) && busy('look')
              ? 'The design is being looked at now.'
              : x.includes('injected bug') && busy('strength')
                ? 'The tests are being strengthened now.'
                : x,
          )
        // A doubt that somebody can settle comes with that as an answer, and is the advice as long as it was not tried.
        const look = !busy('look') && gates.some((g) => g.id === 'design' && g.state === 'not-evaluated'),
          harden =
            !gap &&
            !missed &&
            !busy('strength') &&
            !of('strength').some((x) => x.created > r.updated) &&
            doubts.some((x) => x.includes('injected bug')),
          wait = busy('look') || busy('strength')
        // What the look found and did not call blocking is said as well, where it is decided.
        const flaws = of('look').some((x) => x.status === 'done' && x.created > r.updated)
          ? s
              .nodes<IssueData>(p, 'issue')
              .filter((x) => x.status === 'open' && x.data.source === 'design-review' && x.data.severity !== 'low')
          : []
        if (flaws.length)
          doubts.push(
            `The design was looked at. ${flaws.length === 1 ? 'One thing is' : `${flaws.length} things are`} worth fixing, though nothing that blocks a release: ${flaws
              .slice(0, 3)
              .map((x) => `\u201c${x.title}\u201d`)
              .join(', ')}.`,
          )
        const rest = held.untried ?? 0
        if (rest)
          doubts.unshift(`${rest === 1 ? 'One line' : `${rest} lines`} outside ${at} ${rest === 1 ? 'was' : 'were'} used in no test.`)
        const faults = s
            .nodes<IssueData>(p, 'issue')
            .filter((x) => x.status === 'open' && ['review', 'security', 'own'].includes(x.data.source)),
          known = faults.filter((x) => x.data.severity !== 'low')
        if (known.length)
          doubts.unshift(
            `${known.length === 1 ? 'One known fault is' : `${known.length} known faults are`} still open: ${known
              .slice(0, 3)
              .map((x) => `\u201c${x.title}\u201d`)
              .join(', ')}.`,
          )
        if (faults.length > known.length)
          doubts.push(
            `${faults.length - known.length === 1 ? 'One small known fault is' : `${faults.length - known.length} small known faults are`} still open. They are listed under Operate.`,
          )
        const shown = (change.data as { shown?: Shown }).shown
        ask({
          id: 'release',
          kind: 'release',
          since: r.updated,
          change: change.id,
          title: brief(change.title),
          by: `It changes ${at}, so you decide`,
          why: shown ? shown.says : fresh ? '' : 'It adds no new requirement.',
          doubt: shortDoubt(busy('look') ? gates.filter((g) => g.id !== 'design') : gates, flaws.length, rest, known.length),
          points: held.areas.flatMap((a) => [
            ...(a.how ?? []),
            `${cap(AT[a.harm])}: ${a.tried === null ? `${a.lines} ${a.lines === 1 ? 'line' : 'lines'}, which cannot be followed` : a.tried === a.lines ? (a.lines === 1 ? 'its one line was used in the tests' : `all ${a.lines} lines were used in the tests`) : `${a.tried} of ${a.lines} lines were used in the tests`}`,
          ]),
          choices: [
            {
              id: 'yes',
              label: 'Release it',
              then: live ? `As version ${live + 1}. You can go back to version ${live}.` : 'It becomes version 1.',
            },
            ...(look
              ? [
                  {
                    id: 'look',
                    label: 'Have the design looked at first',
                    then: `${usual(s, ['design-review'])}Then you are asked again.`,
                  },
                ]
              : []),
            ...(harden
              ? [
                  {
                    id: 'strengthen',
                    label: 'Strengthen the tests first',
                    then: `${usual(s, ['qa'])}Then you are asked again.`,
                  },
                ]
              : []),
            ...(gap || missed || rest
              ? [
                  {
                    id: 'prove',
                    label: 'Test the rest first',
                    then: `${usual(s, ['engineer', 'builder'], ['qa'])}Then you are asked again.`,
                  },
                ]
              : []),
            { id: 'no', label: 'Take it back out', then: `${stays}.` },
          ],
          recommended: gap || missed ? 'prove' : look ? 'look' : harden ? 'strengthen' : unseen || wait ? null : 'yes',
          because:
            gap || missed
              ? gap
                ? `No test used ${gap === 1 ? 'one line' : `${gap} lines`} that could harm ${at}, so nobody knows whether ${gap === 1 ? 'it is' : 'they are'} right.`
                : `A bug injected into ${at} went unnoticed, so a real one could too.`
              : look
                ? 'Nobody has looked at its pages since the last change.'
                : harden
                  ? doubts.find((x) => x.includes('injected bug'))!
                  : wait
                    ? 'Something about it is being looked into right now, so wait for that.'
                    : unseen
                      ? 'Part of it cannot be followed by a machine, so look at that part yourself.'
                      : `Every line that touches ${at} was used in a test, and what worked before still does.`,
          own: OWN.release,
          doubts,
          see: { view: 'changes', at: change.id, label: 'See the whole change' },
        })
      }
    }
    const design = s.node(p, 'design')
    if (design?.status === 'draft' && d.factory.asks(p, 'design'))
      ask({
        id: 'design',
        kind: 'design',
        since: design.updated,
        title: `Is this how ${project.name} should look?`,
        why: 'People who had never seen it tried it out, and it was improved after that. Building the pages starts from it.',
        choices: [{ id: 'yes', label: 'Yes, build this', then: 'The pages are built to look and behave like it.' }],
        recommended: null,
        own: OWN.design,
        see: { view: 'design', at: null, label: 'Try the prototype' },
      })
    const last = runs.find((r) => ['create', 'change', 'import', 'release', 'verify'].includes(r.workflow))
    if (last?.status === 'failed' && !s.setting<string[]>('left', []).includes(last.id)) {
      const x = stopped(String(last.error ?? '')),
        more = x.tried > 1,
        asked = typeof last.input['request'] === 'string' ? `\u201c${brief(String(last.input['request']))}\u201d` : 'The work'
      ask(
        {
          id: `failed:${last.id}`,
          kind: 'failed',
          since: last.updated,
          title: `${asked} stopped. How should it go on?`,
          why: x.why,
          points: x.points,
          choices: [
            {
              id: 'yes',
              label: 'Try again',
              then: more
                ? 'The builder starts from what the test saw, with more attempts than before.'
                : 'It goes on from the last step that was finished.',
            },
            { id: 'no', label: 'Leave it', then: 'Nothing is lost. You can still start it again from its page.' },
          ],
          recommended: more ? null : 'yes',
          ...(more
            ? {
                because: `${x.tried} attempts did not settle it, so a word from you helps more than another one: say what may give way, or what matters most.`,
              }
            : {}),
          own: OWN.failed,
          see: { view: 'operate', at: 'runs', label: 'See the work' },
        },
        last,
      )
    }
    for (const x of s.nodes<ProposalData>(p, 'proposal'))
      if (x.status === 'proposed')
        ask({
          id: `proposal:${x.id}`,
          kind: 'proposal',
          since: x.created,
          title: x.title,
          why: x.data.why,
          points: [x.data.request],
          choices: [
            { id: 'yes', label: 'Do it', then: 'It is built and tested like any other change.' },
            { id: 'no', label: 'Leave it', then: 'It is not proposed again.' },
          ],
          recommended: 'yes',
          own: 'Do it differently',
          see: { view: 'operate', at: 'settings', label: 'See what is looked after' },
        })
    for (const i of s.nodes<{ action?: string }>(p, 'incident'))
      if (i.status === 'open')
        ask({
          id: `incident:${i.id}`,
          kind: 'incident',
          since: i.created,
          title: i.title,
          why: i.data.action ? `The product was ${i.data.action}.` : 'Recovery is under way.',
          choices: [],
          recommended: null,
          see: { view: 'operate', at: 'issues', label: 'See what happened' },
        })
  }
  const today = Number(
    s.get(
      "SELECT count(*) n FROM events WHERE type IN ('lesson.shared','lesson.project','lesson.dismissed') AND actor='owner' AND ts>?",
      Date.now() - DAY,
    )!.n,
  )
  const rules = s.projects().flatMap((p) =>
    p.archived
      ? []
      : s
          .nodes<LessonData>(p.id, 'lesson')
          .filter((l) => l.status === 'candidate' && l.data.about === 'product')
          .map((l): Ask => ({
            id: `rule:${l.id}`,
            project: p.id,
            kind: 'rule',
            since: l.created,
            title: 'Should all your products follow this rule?',
            why: `Learned from work on ${p.name}.`,
            points: [l.title, ...(l.data.text === l.title ? [] : [l.data.text])],
            choices: [
              { id: 'all', label: 'Yes, everywhere', then: 'Every builder is told, and work that breaks it is held back.' },
              { id: 'here', label: `Only in ${p.name}`, then: 'Your other products stay as they are.' },
              { id: 'no', label: 'No, forget it', then: 'It is not proposed to you again.' },
            ],
            recommended: null,
            own: OWN.rule,
            see: null,
            by: BY.rule,
            holds: null,
          })),
  )
  const rank = (a: Ask) => (a.kind === 'incident' ? 0 : a.kind === 'rule' || a.kind === 'proposal' ? 2 : 1)
  return [...out, ...rules.sort((a, b) => b.since - a.since).slice(0, Math.max(0, PROPOSALS - today))].sort(
    (a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.since - b.since : 0),
  )
}

/** Takes the owner's answer to one of them: a choice, or their own words. */
export async function settle(d: Deps, p: string, id: string, choice: string | null, text: string): Promise<void> {
  const ask = inbox(d).find((a) => a.project === p && a.id === id),
    f = d.factory
  if (!ask) throw new Error('That was settled already')
  const said = text.trim()
  if (choice ? !ask.choices.some((c) => c.id === choice) : !said || !ask.own)
    throw new Error('Choose one of the answers, or write your own')
  const of = id.slice(id.indexOf(':') + 1),
    yes = choice === 'yes'
  switch (ask.kind) {
    case 'question':
      return f.answerOne(p, of, choice ?? said)
    case 'release':
      if (choice === 'prove') return f.proveRest(p, ask.change!)
      if (choice === 'look') return void f.look(p)
      if (choice === 'strengthen') return void f.testChecks(p)
    // falls through
    case 'blueprint':
    case 'design':
      return f.approve(p, ask.kind, yes, said || undefined)
    case 'failed': {
      const r = d.engine.get(of)!
      if (choice === 'no') return d.store.setSetting('left', [...d.store.setting<string[]>('left', []), of].slice(-200))
      return d.engine.retry(of, { retries: Number(r.input['retries'] ?? 0) + 1, ...(said ? { guidance: said } : {}) })
    }
    case 'proposal':
      return f.orders.settle(p, of, yes, said)
    case 'rule':
      return f.settleLesson(p, of, choice === 'here' ? 'project' : choice === 'no' ? 'dismissed' : 'shared', said)
    default:
      throw new Error('There is nothing to decide here')
  }
}
