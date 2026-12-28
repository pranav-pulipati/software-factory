import { answers, type Blueprint, type CapabilitySpec } from '../kernel/types.ts'
import { bool, int, list, obj, oneOf, str, type Schema } from '../agents/schema.ts'

const question = obj(
  {
    id: str('short kebab-case id'),
    question: str(),
    why: str('what this changes about the product'),
    options: list(str(), '2 to 4 concrete answers'),
    recommended: str('exactly one of the options'),
    effects: list(
      str(),
      'for every option, in the same order, what people would then notice in the product: one plain line of at most 14 words',
    ),
    because: str('why you recommend that one: at most 18 words'),
  },
  ['effects', 'because'],
)
export const INTERVIEW = obj({
  name: str('working product name, 1-3 words'),
  summary: str('the idea as understood, one or two sentences'),
  questions: list(question),
})
export const BRIEF = obj(
  {
    summary: str(),
    problem: str(),
    users: str(),
    success: list(str()),
    constraints: list(str()),
    assumptions: list(str('something decided without the owner saying so')),
    pages: bool('whether people will use this product as pages in a browser'),
    followUps: list(question, 'only if an answer contradicts another or leaves the product undefined; usually empty'),
  },
  ['pages'],
)
export const RESEARCH = obj({
  findings: list(obj({ title: str(), url: str('page actually read'), insight: str(), implication: str('what it means for this product') })),
  recommendation: str('how the evidence should shape the product'),
})
const called = str('two to five words by which a person finds it in a list, such as "Rent added every month"; no full stop')
export const NAMES = obj({ names: list(obj({ id: str(), name: called })) })
export const BLUEPRINT = obj(
  {
    name: str(),
    summary: str(),
    users: str(),
    outOfScope: list(str()),
    stack: str('languages, frameworks and storage, with the reason in one line'),
    runtime: obj({
      surface: oneOf(['web', 'service', 'cli', 'library']),
      install: str(),
      build: str(),
      test: str(),
      start: str(),
      health: str(),
    }),
    contract: str('Markdown. Everything needed to use the product from outside. At most about 12,000 characters'),
    capabilities: list(
      obj({
        id: str(),
        title: str(),
        summary: str(),
        claims: list(obj({ id: str(), statement: str(), importance: oneOf(['must', 'should']), name: called }, ['name'])),
      }),
    ),
    tasks: list(
      obj(
        {
          id: str(),
          title: str(),
          instructions: str(),
          claims: list(str()),
          dependsOn: list(str()),
          owns: list(str()),
          pages: bool('web only: it makes or changes what people see, so it waits for the design'),
        },
        ['pages'],
      ),
    ),
    decisions: list(obj({ title: str(), choice: str(), reason: str(), alternatives: str() })),
    risks: list(str()),
    seam: obj(
      {
        pages: list(
          str('path, or folder ending in /'),
          'every path that belongs to whoever makes the pages; all others belong to the engineer underneath',
        ),
        file: str('path of the interface file, such as src/seam.ts'),
        between: str(
          'Code of the interface between the two, as a file both copy: names, signatures and types of the data each page is given, and of what a page sends',
        ),
        second: obj({
          title: str('the half in a few words'),
          paths: list(str('path, or folder ending in /'), 'every path of the second engineer, tests included; none of the pages'),
          file: str('path of the interface file between the two engineers, such as src/core.ts'),
          between: str(
            'Real code both rely on: the tables as SQL in a constant, the types of what is kept, and the signature of every function one half calls from the other, with the module it lives in',
          ),
        }),
      },
      ['second'],
    ),
  },
  ['seam'],
)
export const TOLD = obj({ install: str(), build: str(), test: str(), start: str('as it was, unless that changed too') })
/** The plan of somebody who builds it themselves: what others need to know who check it, and nothing for the drawer. */
export const LEAN = obj({
  name: str(),
  summary: str('one or two sentences'),
  users: str(),
  outOfScope: list(str()),
  stack: str('one line'),
  runtime: BLUEPRINT.properties!.runtime!,
  contract: str(
    'Markdown, at most about 10,000 characters. Everything somebody needs to use the product from outside who never sees the code',
  ),
  capabilities: BLUEPRINT.properties!.capabilities!,
  decisions: list(obj({ title: str(), choice: str(), reason: str() }), 'at most six: what the owner might have wanted otherwise'),
})
/** The same as the blueprint everybody else knows, with one piece of work that is everything. */
export const whole = (x: any): Blueprint => ({
  ...x,
  risks: [],
  decisions: x.decisions.map((d: any) => ({ alternatives: '', ...d })),
  tasks: [
    {
      id: 'work',
      title: 'The first version',
      instructions: '',
      claims: x.capabilities.flatMap((c: any) => c.claims.map((y: any) => y.id)),
      dependsOn: [],
      owns: ['/'],
    },
  ],
})
/** What a change does to a blueprint, and nothing about what stays. Writing the whole plan again took longer than some changes take to build. */
export const CHANGE = obj({
  summary: str('the new one-paragraph summary of the product, or empty when it stays'),
  runtime: BLUEPRINT.properties!.runtime!,
  contractEdits: list(
    obj({
      find: str('text copied exactly from the current contract, long enough to occur only once'),
      replace: str('what stands there instead'),
    }),
    'only where existing text is no longer true or needs a word added in place',
  ),
  contractAdd: str('Markdown for everything new, appended to the contract; empty when edits say it all'),
  capabilities: list(
    obj({
      id: str('an existing id, or a new one'),
      title: str(),
      summary: str(),
      claims: list(
        obj(
          {
            id: str('a new id, or an existing one whose statement changes'),
            statement: str(),
            importance: oneOf(['must', 'should']),
            name: called,
          },
          ['name'],
        ),
        'only new and changed claims',
      ),
    }),
    'only capabilities that get new or changed claims',
  ),
  retire: list(str(), 'ids of claims that are no longer true'),
  tasks: BLUEPRINT.properties!.tasks!,
  decisions: BLUEPRINT.properties!.decisions!,
  risks: list(str(), 'only new ones'),
  inScopeNow: list(
    str(),
    'entries of outOfScope, copied exactly, that this change brings into the product, also when it brings in only a part of one',
  ),
  stillOut: list(
    str(),
    'for each of those entries that names more than this change brings: what of it stays out of scope, as an entry of its own',
  ),
})
/** The same without tasks: one builder makes the whole change, and has already begun. */
const { tasks: _tasks, ...ADDS } = CHANGE.properties!
export const PROMISES = obj(
  {
    ...ADDS,
    sensitive: bool(
      'true only when a mistake in it could let someone do or see what they must not: sign-in, rights, secrets, data of other people, what is reachable over a network, or shell commands, queries, file paths or markup put together from untrusted input. An ordinary option, view, calculation or message is false',
    ),
    called: str('the change in two to five everyday words, such as "Let people move out"'),
  },
  ['called'],
)
export const asChange = (x: Omit<Change, 'tasks'>, before: Blueprint, title: string): Change => {
  const old = new Map(before.capabilities.flatMap((c) => c.claims).map((c) => [c.id, c.statement]))
  return {
    ...x,
    tasks: [
      {
        id: 'work',
        title,
        instructions: '',
        claims: x.capabilities
          .flatMap((c) => c.claims)
          .filter((c) => old.get(c.id) !== c.statement)
          .map((c) => c.id),
        dependsOn: [],
        owns: ['/'],
      },
    ],
  }
}
export interface Change {
  summary: string
  runtime: Blueprint['runtime']
  contractEdits: { find: string; replace: string }[]
  contractAdd: string
  capabilities: CapabilitySpec[]
  retire: string[]
  tasks: Blueprint['tasks']
  decisions: Blueprint['decisions']
  risks: string[]
  inScopeNow: string[]
  stillOut?: string[]
}
/** The blueprint after a change, and what is wrong with the change. */
export function applyChange(b: Blueprint, c: Change): { plan: Blueprint; problems: string[] } {
  const problems: string[] = [],
    known = new Set(b.capabilities.flatMap((x) => x.claims).map((x) => x.id)),
    retired = new Set(c.retire),
    touched = new Set(c.capabilities.flatMap((x) => x.claims).map((x) => x.id))
  let contract = b.contract
  for (const e of c.contractEdits) {
    const n = e.find ? contract.split(e.find).length - 1 : 0
    if (n !== 1)
      problems.push(`contractEdits: "${e.find.slice(0, 80)}" occurs ${n} times in the contract; copy text that occurs exactly once`)
    else contract = contract.replace(e.find, () => e.replace)
  }
  if (c.contractAdd.trim()) contract = `${contract.trimEnd()}\n\n${c.contractAdd.trim()}\n`
  for (const x of retired)
    if (!known.has(x)) problems.push(`retire: there is no claim ${x}`)
    else if (touched.has(x)) problems.push(`claim ${x} is both changed and retired`)
  const next = new Map(c.capabilities.map((x) => [x.id, x]))
  const capabilities = b.capabilities
    .map((cap) => {
      const d = next.get(cap.id)
      next.delete(cap.id)
      const own = new Map(d?.claims.map((x) => [x.id, x]) ?? []),
        claims = cap.claims
          .filter((x) => !retired.has(x.id))
          .map((x) => {
            const y = own.get(x.id)
            own.delete(x.id)
            return y ?? x
          })
      return { ...cap, title: d?.title || cap.title, summary: d?.summary || cap.summary, claims: [...claims, ...own.values()] }
    })
    .filter((cap) => cap.claims.length)
  return {
    problems,
    plan: {
      ...b,
      summary: c.summary.trim() || b.summary,
      runtime: c.runtime,
      contract,
      capabilities: [...capabilities, ...next.values()],
      tasks: c.tasks,
      decisions: c.decisions,
      risks: [...b.risks, ...c.risks],
      outOfScope: [
        ...b.outOfScope.filter((x) => !c.inScopeNow.includes(x)),
        ...(c.stillOut ?? []).filter((x) => !b.outOfScope.includes(x) || c.inScopeNow.includes(x)),
      ],
    },
  }
}
/** How a change is shown to the person who decides about it. */
export const GUIDED = obj({
  parts: list(
    obj({
      name: str('one to three everyday words for what it is for, such as "Money rules" or "What people see"; never a file name'),
      does: str('one plain sentence of at most 100 characters'),
      kind: oneOf(
        ['screen', 'door', 'key', 'book', 'sums', 'store', 'carry', 'rules', 'compare', 'print', 'hint', 'clock'],
        'the thing whose model stands for it: screen shows, door lets in, key knows who, book writes down, sums calculates, store keeps, carry moves things, rules decides, compare ranks and finds, print writes out, hint helps, clock does things in time. Different parts, different things if it can be',
      ),
      files: list(str('a path from the list, or a folder with a slash at the end')),
    }),
    'four to seven, from what people touch to what everything rests on',
  ),
  tours: list(
    obj({
      claim: str('id of the recorded promise'),
      title: str('the action as its user would say it, such as "Add an expense"; at most 40 characters'),
      begins: int('number of the moment in which the action begins'),
      begin: str('what the person does there, one short sentence'),
      steps: list(
        obj({
          part: str('name of the part'),
          says: str('what happens there now, one plain sentence of at most 130 characters, with the values from the recording'),
        }),
        'three to seven, in the order in which it happens',
      ),
      ends: int('number of the moment that shows the result'),
      end: str('what the person sees now, one short sentence'),
    }),
    'two or three quite different actions, the most typical first',
  ),
})
export const SHOWN = obj({
  name: str('the change in two to five everyday words, at most 40 characters, such as "Let people move out"; no full stop'),
  says: str('one plain sentence, at most 140 characters: what somebody can do now, or what is different for them'),
  before: str('what the picture or answer without the change shows, in at most twelve words'),
  after: str('the same for the one with the change'),
})
export const CHECKS = obj({ summary: str(), written: list(str('claim id')) })
export const VERDICTS = obj({
  verdicts: list(
    obj(
      {
        claim: str(),
        fault: oneOf(['product', 'check', 'specification', 'outdated']),
        reason: str(),
        observation: str(
          'for the builder: what someone using the product would see go wrong, and what the specification says instead. Never mention the check.',
        ),
        corrections: list(
          obj({ find: str('text that occurs exactly once in the contract'), replace: str() }),
          'only for the verdict outdated: the passages of the contract that the files show to be out of date',
        ),
      },
      ['corrections'],
    ),
  ),
})
export const MISSES = obj({
  faults: list(
    obj({
      number: int(),
      reason: str(),
      noticeable: bool('whether someone using the product could ever see a difference, whatever the specification says about it'),
      visible: bool('whether it is noticeable and the specification also decides which behaviour is right'),
      claim: str('the id of an existing claim that already promises the behaviour, or empty when none does'),
      promise: str(
        'when no claim promises it: one sentence that does, in the style of the existing claims, true of the healthy product and testable from outside; empty otherwise',
      ),
      capability: str('the id of the capability it belongs to, or empty when a claim exists'),
      behaviour: str('what the check should try and see, in terms of the specification and from outside. Never mention code.'),
    }),
  ),
})
export const BUILT = obj({ summary: str('what was built and how it was tried'), concerns: list(str()) })
export const HELPED = obj({
  summary: str('what was done and how it was tried, in a few sentences'),
  decisions: list(str(), 'what you decided that others should know, each with its reason; none when nothing was left to you'),
  open: list(str(), 'whatever was not settled by the instructions, or does not work yet'),
})
export const DESIGNED = obj({ note: str('one sentence for the version list'), rationale: str() })
export const WALKED = obj({
  goals: list(
    obj({
      goal: str(),
      reached: bool(),
      way: str('what you did, in order, in the words on the screen'),
      unsure: str('where you hesitated and what you expected there, or empty'),
    }),
    'one entry for every goal',
  ),
  troubles: list(
    obj({
      where: str('the screen, and the words on it'),
      what: str('what you expected, and what you found instead'),
      weight: oneOf(
        ['stops', 'slows', 'jars'],
        'stops: you would have given up. slows: you found it, but later than you should have. jars: it worked and felt wrong',
      ),
    }),
    'only what happened to you; none when nothing did',
  ),
})
const review = (more: Record<string, Schema> = {}) =>
  obj({
    summary: str(),
    earlier: list(
      obj({ number: int('of the earlier finding'), resolved: bool('false when it is still there, or you cannot tell') }),
      'one entry for every earlier finding you were given',
    ),
    issues: list(
      obj({
        title: str(),
        severity: oneOf(['critical', 'high', 'medium', 'low']),
        detail: str('evidence and how to fix it'),
        file: str('path, or empty'),
        ...more,
      }),
    ),
    touches: list(
      obj({
        harm: oneOf(
          ['access', 'stored', 'outside', 'relied'],
          'access: sign-in and rights; stored: data people saved; outside: what strangers can send; relied: what other programs use',
        ),
        file: str('path of the changed file that does it'),
        how: str('for the owner, one plain sentence of at most 15 words: what is different there now'),
      }),
      'what this change does harm to if it is wrong, by its effect: a number that decides when saved data is deleted touches stored data. Only real effects, at most one for each kind; often empty',
    ),
  })
export const ROUNDS = obj({
  says: str('what you looked at and what you found, in one or two plain sentences for the owner'),
  proposals: list(
    obj({
      title: str('the change in at most ten words, as something to do'),
      why: str('what you saw that speaks for it, with the place and the number, in one or two sentences'),
      request: str('the request for the change, complete by itself'),
    }),
    'at most three, the most useful first; empty when nothing is needed',
  ),
})
export const ANSWERED = obj({
  answer: str('what is so, in at most four short sentences, the answer itself first, and what was never tried last'),
  wish: str(
    'if something should change because of this, the request for it in the words of the owner, complete by itself; otherwise empty',
  ),
})
export const PAGES = obj({
  summary: str('what the pages are like, and what the engineer has to know to connect them'),
  decisions: list(str(), 'what somebody has to know who changes them later, and what in the interface did not work; empty when nothing'),
})
export const OWN_LOOK = obj({
  summary: str('what you looked at and what you conclude, in one or two sentences'),
  issues: list(
    obj({
      title: str(),
      severity: oneOf(['high', 'medium', 'low'], 'high: what the step is there to prevent is happening. medium or low: worth knowing'),
      detail: str('evidence and what to do about it'),
      file: str('path, or empty'),
    }),
    'only what the step asks for and you have confirmed; none is a good result',
  ),
})
export const REVIEW = review()
/** For a reader who also holds the work against the owner's rules. */
export const REVIEW_BY_RULES = review({ rule: int("number of the owner's rule that it breaks, or 0") })
const broke = bool('it worked before this change, was not asked to change, and is wrong now; false when it was wrong before as well')
const seen = bool('you ran a case and saw it go wrong; false for what you only read')
/** For a reader who tries what it doubts. */
export const REVIEW_TRIED = review({ seen })
export const REVIEW_TRIED_BY_RULES = review({ rule: int("number of the owner's rule that it breaks, or 0"), seen })
/** For a reader who runs what was there before beside what is there now. */
export const REVIEW_BESIDE = review({ broke, seen })
export const REVIEW_BESIDE_BY_RULES = review({ rule: int("number of the owner's rule that it breaks, or 0"), broke, seen })
export const LESSONS = obj({
  lessons: list(
    obj({
      title: str('the lesson as one plain sentence of at most 90 characters'),
      text: str('actionable, no product or customer details'),
      about: oneOf(
        ['product', 'checks'],
        'product: how products should behave or be built, which somebody who does not write code can agree to or refuse; checks: how to test or to work',
      ),
      general: bool('useful outside this project'),
    }),
  ),
})

export type SchemaOf = Schema

/** Ids are addresses. How they are spelled is put right here, because sending a whole plan back for it costs a minute and a half. */
export function spellIds(b: Blueprint): Blueprint {
  const spell = (x: string) =>
    x
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-')
      .replace(/[.-]*([.-])[.-]*/g, '$1')
      .replace(/^[.-]+|[.-]+$/g, '')
  const all = [...b.capabilities, ...b.capabilities.flatMap((c) => c.claims), ...b.tasks],
    taken = new Set(all.map((x) => x.id)),
    to = new Map<string, string>()
  for (const { id } of all) {
    const s = spell(id)
    if (s && s !== id && !taken.has(s)) {
      to.set(id, s)
      taken.add(s)
    }
  }
  const now = (id: string) => to.get(id) ?? id
  for (const x of all) x.id = now(x.id)
  for (const t of b.tasks) {
    t.claims = t.claims.map(now)
    t.dependsOn = t.dependsOn.map(now)
  }
  return b
}
/** Semantic checks on a plan. Everything here is cheap to test and expensive to discover later. */
export function lintBlueprint(b: Blueprint, previous?: CapabilitySpec[], existing = false): string[] {
  const out: string[] = [],
    id = /^[a-z0-9]+([.-][a-z0-9]+)*$/
  const claims = b.capabilities.flatMap((c) => c.claims),
    ids = claims.map((c) => c.id),
    tasks = new Map(b.tasks.map((t) => [t.id, t]))
  const all = [...b.capabilities.map((c) => c.id), ...ids, ...b.tasks.map((t) => t.id)]
  for (const x of all) if (!id.test(x)) out.push(`id "${x}" must be lower-case words joined by "." or "-"`)
  for (const x of new Set(all.filter((x, i) => all.indexOf(x) !== i))) out.push(`id "${x}" is used twice`)
  if (!claims.length) out.push('there are no claims')
  if (claims.length > Math.max(40, (previous ?? []).flatMap((c) => c.claims).length + 20))
    out.push(`${claims.length} claims is too many to verify well; keep the 40 that matter`)
  for (const c of b.capabilities) if (!c.claims.length) out.push(`capability ${c.id} has no claims`)
  const old = new Map((previous ?? []).flatMap((c) => c.claims).map((c) => [c.id, c.statement]))
  const fresh = claims.filter((c) => old.get(c.id) !== c.statement).map((c) => c.id)
  if (existing && b.tasks.length) out.push('describe what exists; there are no tasks yet')
  if (!existing) for (const c of fresh) if (!b.tasks.some((t) => t.claims.includes(c))) out.push(`no task implements claim ${c}`)
  if (!existing && !b.tasks.length) out.push('there are no tasks')
  for (const t of b.tasks) {
    for (const c of t.claims) if (!ids.includes(c)) out.push(`task ${t.id} refers to unknown claim ${c}`)
    for (const d of t.dependsOn) if (!tasks.has(d)) out.push(`task ${t.id} depends on unknown task ${d}`)
    if (!t.owns.length) out.push(`task ${t.id} owns no paths`)
  }
  const before = (t: string, seen = new Set<string>()): Set<string> => {
    for (const d of tasks.get(t)?.dependsOn ?? [])
      if (!seen.has(d)) {
        seen.add(d)
        before(d, seen)
      }
    return seen
  }
  for (const t of b.tasks) if (before(t.id).has(t.id)) out.push(`task ${t.id} depends on itself`)
  const norm = (p: string) => p.replace(/^\.?\/|\*+.*$/g, '').replace(/\/$/, '')
  for (const [i, a] of b.tasks.entries())
    for (const c of b.tasks.slice(i + 1)) {
      if (before(a.id).has(c.id) || before(c.id).has(a.id)) continue
      const hit = a.owns.find((x) =>
        c.owns.some((y) => {
          const p = norm(x),
            q = norm(y)
          return !p || !q || p === q || p.startsWith(q + '/') || q.startsWith(p + '/')
        }),
      )
      if (hit !== undefined)
        out.push(`tasks ${a.id} and ${c.id} could run at the same time but both own "${hit}"; add a dependency or separate the paths`)
    }
  const second = b.seam?.second
  if (second) {
    if (!second.paths.length || second.paths.some((x) => !norm(x)))
      out.push('seam.second.paths must name the files or folders of the second engineer, not everything')
    const hit = second.paths.find((x) =>
      b.seam!.pages.some((y) => {
        const p = norm(x),
          q = norm(y)
        return p === q || p.startsWith(q + '/') || q.startsWith(p + '/')
      }),
    )
    if (hit) out.push(`"${hit}" belongs both to the pages and to the second engineer`)
    if (second.file === b.seam!.file) out.push('seam.second.file must be another file than seam.file')
  }
  const r = b.runtime
  if (!r.start.trim() && r.surface !== 'library') out.push('runtime.start is empty')
  if (!existing && !previous && !r.test.trim()) out.push('runtime.test is empty: the product needs its own automated tests')
  if (answers(r.surface) && !r.health.startsWith('/')) out.push('runtime.health must be a path such as /healthz')
  if (!answers(r.surface) && r.health) out.push(`runtime.health must be empty for a ${r.surface}`)
  if (b.contract.length < 200) out.push('the contract is too thin for QA to write checks from')
  return out
}

const harm = oneOf(['access', 'stored', 'outside', 'relied', 'behaviour', 'looks'])
export const WAY = obj({
  steps: list(
    obj({
      id: str('as it was, or empty for a new one'),
      name: str('one to four words, at most 40 characters'),
      text: str('what to look for, as a question or an instruction to somebody who reads the work'),
      at: oneOf(['plan', 'work', 'release']),
      when: list(harm),
      over: int('only when more lines than this change; 0 for any size'),
      stops: bool('true: what it finds sends the work back; false: it is only written down'),
    }),
    'all steps there should be, in their order',
  ),
  ask: obj({ questions: bool(), plan: bool(), design: bool() }),
  release: list(obj({ touches: harm, goes: oneOf(['always', 'proven', 'ask']) }), 'one entry for each of the six'),
  said: str('one or two sentences to the owner: what you understood, or what cannot be done here and why'),
})
