/** Shared vocabulary. The UI imports this file, so it must stay free of runtime dependencies. */

export type ClaimState = 'unproven' | 'proven' | 'stale' | 'refuted'
export type Autonomy = 'guided' | 'autonomous'
export type Role =
  | 'interviewer'
  | 'researcher'
  | 'architect'
  | 'designer'
  | 'qa'
  | 'builder'
  | 'engineer'
  | 'helper'
  | 'visitor'
  | 'referee'
  | 'reviewer'
  | 'security'
  | 'design-review'
  | 'historian'

export type NodeKind =
  | 'brief'
  | 'question'
  | 'finding'
  | 'capability'
  | 'claim'
  | 'task'
  | 'decision'
  | 'design'
  | 'check'
  | 'release'
  | 'incident'
  | 'issue'
  | 'lesson'
  | 'change'
  | 'proposal'

export type Relation =
  | 'has-claim' // capability -> claim
  | 'implements' // task -> claim
  | 'depends-on' // task -> task
  | 'checks' // check -> claim
  | 'touches' // task -> file path (dst is "file:<path>")
  | 'found-in' // issue | incident -> release
  | 'caused' // change | incident -> task

export interface GraphNode<D = Record<string, unknown>> {
  id: string
  project: string
  kind: NodeKind
  title: string
  status: string
  data: D
  created: number
  updated: number
}
export interface Edge {
  src: string
  rel: Relation
  dst: string
}

export interface Project {
  id: string
  name: string
  idea: string
  created: number
  archived: boolean
  paused: boolean
  settings: ProjectSettings
}
/** What may happen on GitHub for one product without the owner. Everything is off until they switch it on. */
export interface GitHubLink {
  /** Issues with this label are taken as work. */ label: string
  issues: boolean
  /** Finished work opens a pull request. */ open: boolean
  /** Says on the issue that it was seen, or could not be finished. */ answer: boolean
  merge: boolean
  since: number
}
/** Issues in Linear that become work for one product. */
export interface LinearLink {
  label: string
  /** Says on the issue what came of it. */ answer: boolean
}
export interface LinearState {
  /** The owner gave a key. */ possible: boolean
  link: LinearLink | null
  problem: string | null
  at: number | null
}
/** What is connected for all products: the last characters of the Linear key, and where messages go. */
export interface Connections {
  linear: string | null
  messages: string | null
}
export interface GitHubState {
  possible: boolean
  repo: string | null
  link: GitHubLink | null
  problem: string | null
  /** Issues with the label that were not taken, and why. */ held: { number: number; title: string; url: string; why: string }[]
  at: number | null
}
/** Something the owner wants looked after without asking for it each time. */
export interface Order {
  id: string
  words: string
  when: 'day' | 'week' | 'month' | 'release'
  /** The first proposal of a round begins by itself. */ act: boolean
  on: boolean
  since: number
  last: { at: number; says: string; found: number } | null
}
export interface ProposalData {
  why: string
  request: string
  order: string
}
export interface ProjectSettings {
  orders?: Order[]
  github?: GitHubLink
  linear?: LinearLink
  autonomy: Autonomy
  research: boolean
  /** The owner's own repository, when the project was brought in rather than started here. */
  source?: {
    path: string
    branch: string
    /** What the factory last took from it. */ base: string
    /** The commit for which the commands that build and test it were last known to be right. */ built?: string
    dirty?: boolean
    /** Why the owner's newest commits could not be taken in. */ problem?: string
    /** Claims that did not hold when it arrived. */ broken?: string[]
    /** Claims that commits of others undid, and when that was seen. */ undone?: Record<string, number>
  }
  /** Hosts outside this machine that released versions may reach over HTTPS. */
  hosts?: string[]
  /** The network whose devices may open the live product, known by its router. */
  nearby?: { router: string; name: string }
  /** The owner's server, and what was last put there. */
  target?: { host: string; port: number; version?: number; at?: number; note?: string }
  /** Desired delivery date; a constraint reported against, never a reason to skip a gate. */
  deadline?: string
  /** Per-role model override, e.g. { builder: 'claude:opus' }. */
  models?: Partial<Record<Role, string>>
}

/** Whether phones on the owner's network can open the product, and what stands in the way. */
export interface Nearby {
  on: boolean
  network?: string
  /** Null while the computer is on another network. */ url?: string | null
  /** The product itself turns away visitors who call it by this address. */ refused?: boolean
  /** The command that lets the port through the owner's firewall. */ firewall?: string | null
}

export interface FactoryEvent {
  seq: number
  project: string
  ts: number
  type: string
  actor: string
  run: string | null
  data: Record<string, unknown>
}

export interface Evidence {
  id: string
  project: string
  subject: string
  /** 'attempt' is a run against a candidate that was not merged; it never changes a claim's state. */
  kind: 'claim' | 'gate' | 'attempt'
  commit: string
  pass: boolean
  ts: number
  summary: string
  data: Record<string, unknown>
  /** File names inside the project's evidence directory. */
  artifacts: string[]
}

/** One step of a recorded check. `box` is the part of the picture it touched, as fractions; `frame` names a picture in the evidence folder. */
export interface ReelStep {
  kind: 'open' | 'click' | 'type' | 'choose' | 'press' | 'run' | 'ask' | 'restart' | 'hold' | 'end'
  at: number
  what?: string
  value?: string
  code?: number
  output?: string
  saw?: string
  wanted?: string
  failed?: boolean
  box?: number[]
  frame?: string
  /** Many requests of one kind, told as one step: what each of them got. */ crowd?: {
    got: 'some' | 'none' | 'no' | 'broke'
    id?: string
  }[]
}

export type RunStatus = 'queued' | 'running' | 'waiting' | 'parked' | 'done' | 'failed' | 'cancelled'
export interface Run {
  id: string
  project: string
  workflow: string
  status: RunStatus
  input: Record<string, unknown>
  waitingFor: string | null
  wakeAt: number | null
  error: string | null
  created: number
  updated: number
}
export interface Step {
  run: string
  key: string
  status: 'running' | 'done' | 'failed'
  attempt: number
  started: number
  ended: number | null
  error: string | null
}

export interface AgentSession {
  id: string
  project: string
  run: string | null
  step: string | null
  role: Role
  /** The agent that asked for this one, when an agent did. */
  parent: string | null
  model: string
  status: 'running' | 'done' | 'failed'
  started: number
  ended: number | null
  inputTokens: number
  outputTokens: number
  costUsd: number
  summary: string
}

// ---- Product definition -------------------------------------------------------------------

export type Surface = 'web' | 'service' | 'cli' | 'library'
/** Products that keep running and answer over HTTP. The others are run on demand. */
export const answers = (s: Surface) => s === 'web' || s === 'service'

/** How the outside world starts and talks to the product. QA and release both rely on it. */
export interface Runtime {
  surface: Surface
  install: string // may use package registries; '' when nothing to install
  build: string // '' when no build
  test: string // the product's own tests
  start: string // long-running command listening on $PORT; for a cli, the command prefix
  health: string // path answering 2xx when ready; '' for a cli
}
export interface ClaimSpec {
  id: string // stable, e.g. "expenses.total-updates"
  statement: string // plain language, observable from outside
  importance: 'must' | 'should'
  name?: string // two to five words, what a person would call it
}
export interface CapabilitySpec {
  id: string
  title: string
  summary: string
  claims: ClaimSpec[]
}
export interface TaskSpec {
  id: string
  title: string
  instructions: string
  claims: string[]
  dependsOn: string[]
  /** Path prefixes this task may change. Tasks that can run at the same time must not overlap. */
  owns: string[]
  /** False when nothing in it depends on the design, so that it can be built while the design is made. */
  pages?: boolean
  /** Touches sign-in, rights, secrets or what outsiders send, so the code is also reviewed for security. */
  sensitive?: boolean
}
export interface DecisionSpec {
  title: string
  choice: string
  reason: string
  alternatives: string
}
export interface Blueprint {
  name: string
  summary: string
  users: string
  outOfScope: string[]
  runtime: Runtime
  stack: string
  /** Everything needed to use the product from outside: routes, payloads, labels, flags, output. */
  contract: string
  capabilities: CapabilitySpec[]
  tasks: TaskSpec[]
  decisions: DecisionSpec[]
  risks: string[]
  /** Where the product divides between what people see and what lies under it, so that both are built at the same time. */
  seam?: {
    pages: string[]
    file: string
    between: string
    /** The half of what lies under the pages that a second engineer builds, and what the two halves call each other by. */ second?: {
      title: string
      paths: string[]
      file: string
      between: string
    }
  }
}

export interface Question {
  id: string
  question: string
  why: string
  options: string[]
  recommended: string
  answer?: string
  /** What the product does with each option, in their order. */ effects?: string[]
  because?: string
}

export interface Gate {
  /** 'strength' measures the checks themselves and never holds a release. */
  id: 'correctness' | 'build' | 'review' | 'security' | 'accessibility' | 'operability' | 'design' | 'strength'
  mandatory: boolean
  state: 'pass' | 'fail' | 'not-evaluated'
  detail: string
  commit: string | null
  /** For 'strength': faults no check noticed. */
  missed?: { file: string; line: number; before: string; after: string; what: string }[]
}

export interface ProductMap {
  capabilities: (GraphNode & {
    claims: (GraphNode & {
      state: ClaimState
      evidence: Evidence | null
      /** The change it comes with, whose release waits for the owner. */ waits?: { change: string; title: string }
      /** The live version still keeps it. The change that ends it waits for the owner. */ ends?: { change: string; title: string }
    })[]
  })[]
  counts: Record<ClaimState, number>
}

// ---- API views -----------------------------------------------------------------------------

/** Something only the owner can settle. The interface shows these first. */
export interface Attention {
  kind: 'questions' | 'approve-blueprint' | 'approve-design' | 'approve-release' | 'failed' | 'incident' | 'parked'
  title: string
  detail: string
  run?: string
  node?: string
  since: number
}
export interface CapacityView {
  fiveHour: number
  sevenDay: number
  resetsAt: number
  at: number
}
export interface ProjectCard {
  project: Project
  counts: Record<ClaimState, number>
  phase: Phase
  activity: string | null
  attention: Attention[]
  liveUrl: string | null
  /** It has a released version that is not running at the moment. */ stopped: boolean
  costUsd: number
  /** What the product looks like: a screenshot its own checks recorded, or for products without a screen, what it promises. */
  shot: string | null
  promises: string[]
  /** A prototype exists that can be shown until the product can. */
  design: boolean
  /** Something was asked for after the first version. */
  changed: boolean
  /** For products without a screen: something it was asked in a check, and what it answered. */
  sample: { ask: string; answer: string } | null
  /** What speaks against the release that waits for a yes, in a few words. */
  doubt?: string | null
  /** Promises whose recordings show the product best. */
  tries: string[]
}
export type Phase = 'discovery' | 'blueprint' | 'design' | 'building' | 'reviewing' | 'releasing' | 'live' | 'idle' | 'stopped'
/** Who is at work, on what, and who works for whom. A product that rests shows the last thing that was done for it. */
export interface WorkView {
  products: { id: string; resting: boolean; runs: WorkRun[] }[]
}
export interface WorkRun {
  run: Run
  /** What the factory is doing in it now, with or without an agent. */ now: string | null
  agents: WorkAgent[]
  /** Agents that finished in it and are not shown. */ more: number
  /** How many of the requirements it is about are met so far. */ met: { n: number; of: number } | null
}
export interface WorkAgent extends AgentSession {
  task: string | null
  /** What it did last, newest at the end. */ did: string[]
  /** How long such an agent mostly worked on this product before, in ms; null while it is over or when there is too little to go by. */ usual:
    number | null
}
/** What somebody may do: everything, decide what waits, ask for work, or only look. Each includes those after it. */
export type May = 'own' | 'decide' | 'ask' | 'look'
export interface PersonView {
  id: string
  name: string
  may: Exclude<May, 'own'>
  since: number
}
export interface StateView {
  /** Who is looking at this. The owner has no name here. */ me: { id: string; name: string | null; may: May }
  people: PersonView[]
  /** Who else has Ptah open, and at which product. */ here: { id: string; name: string | null; project: string | null }[]
  projects: ProjectCard[]
  /** Agents at work, over all products. */ working: number
  /** Decisions that wait for the owner. */ asks: number
  capacity: CapacityView | null
  models: string[]
  owner: { home: string }
}

/** One version of a product on record. `seconds` is the time in which agents worked on it, `caught` is null where it was not recorded; `tries` counts the promises that were tried again after it went out. */
/** One thing this computer needs. `cure`: what to do when it is missing. */
export interface Fitness {
  what: string
  ok: boolean
  cure: string
}
/** What the middle half of comparable work cost and took. */
export interface Expected {
  of: number
  costUsd: [number, number]
  seconds: [number, number]
}
export interface VersionPast {
  version: number
  at: number
  until: number | null
  status: string
  /** What changed; null for the first. */ what: string | null
  promises: number
  caught: number | null
  costUsd: number
  seconds: number
  tries: number
  failed: number
  incidents: number
}
/** All products beside each other in time. `work`: from and to; `back`: when work did not get through the checks; `of`: every promise there is. */
export interface OverTime {
  products: {
    id: string
    name: string
    work: [number, number][]
    versions: { version: number; at: number; what: string | null; promises: number }[]
    back: number[]
    holds: number
    of: number
    costUsd: number
    seconds: number
  }[]
  days: { at: number; versions: number; promises: number; costUsd: number; seconds: number; back: number }[]
  from: number
  until: number
}
/** One moment of a recording, in the words of whoever explains it. */
export interface Moment {
  says: string
  step: ReelStep
}
/** `files`: paths, or folders with a slash at the end. A tour is one real action: how it begins, which parts do what, how it ends. */
export interface Guide {
  sha: string
  parts: { name: string; does: string; files: string[] }[]
  tours: { claim: string; title: string; begin: Moment; steps: { part: number; says: string }[]; end: Moment }[]
}
/** A product as it is built: its parts from the way in down to what everything rests on, who uses whom, and what each promise runs through. */
export interface Anatomy {
  sha: string
  parts: {
    path: string
    name: string
    does: string | null
    files: number
    lines: number
    /** The lines of each file, the longest first. */ sizes: number[]
    /** 0 is where things come in. */ layer: number
  }[]
  ties: [number, number][]
  /** Parts too small to be shown. */ left: number
  /** For each promise the parts that ran while it was tried, with how many of their lines, from the top down. */ ways: Record<
    string,
    [number, number][]
  >
  /** Parts of which something runs in every promise, if only while the product starts. */ every: number[]
  /** The same product explained: a few parts by what they are for, and real actions followed through them. */
  guide: {
    parts: { name: string; does: string; files: { path: string; lines: number }[]; layer: number }[]
    ties: [number, number][]
    tours: Guide['tours']
  } | null
  /** Whether that was counted on this very version; null when it was never counted. */ followed: boolean | null
}
export interface BriefData {
  summary: string
  problem: string
  users: string
  success: string[]
  assumptions: string[]
  constraints: string[]
  /** People use it as pages in a browser. */ pages?: boolean
}
export interface FindingData {
  url: string
  insight: string
  implication: string
}
/** Something that was wrong with work when it was handed in, and had to be put right before it could land. */
export interface Caught {
  by: 'reader' | 'security' | 'design' | 'check' | 'build' | 'scan'
  title: string
  detail: string
  /** The rule of the owner that it broke. */ rule?: string
}
export interface TaskData extends TaskSpec {
  /** What its reviewer says it touches in effect. */ touches?: { harm: Harm; file: string; how: string }[]
  caught?: Caught[]
  attempts: number
  commit?: string
  lastFailure?: string
  /** Built from the owner's words at once, while the promises are written beside it. */ direct?: boolean
  /** What its engineer said a short request means, before the promises were made from it. */ settled?: string
  /** The first version of a product, which one builder owns from here to its release. */ whole?: boolean
  /** What the designer of its pages made is in the workspace. */ paged?: boolean
}
/** status: 'open' | 'fixed' | 'accepted' */
export interface IssueData {
  source: 'review' | 'security' | 'design-review' | 'scan' | 'audit' | 'accessibility' | 'own'
  /** The owner's step that found it. */ step?: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  detail: string
  file?: string
}
/** status: 'live' | 'previous' | 'failed' | 'stopped' */
export interface ReleaseData {
  version: number
  commit: string
  url: string | null
  notes: string
  dataDir?: string
  dir?: string
  runtime?: Runtime
}
/** As it is kept: `lessons` in the settings. */
export interface StandingRule {
  id: string
  title: string
  data: LessonData
  from: string | null
  by?: 'owner' | 'learned'
  at?: number
}
export interface LessonData {
  text: string
  scope: 'project' | 'global'
  /** Only what is about the product is worth asking its owner. */ about?: 'product' | 'checks'
}

export interface ProjectView {
  project: Project
  phase: Phase
  activity: string | null
  map: ProductMap
  gates: Gate[]
  attention: Attention[]
  brief: BriefData | null
  questions: Question[]
  blueprint: Blueprint | null
  /** A plan waiting for the owner's approval, shown instead of the current blueprint. */
  proposal: Blueprint | null
  findings: GraphNode<FindingData>[]
  tasks: GraphNode<TaskData>[]
  decisions: GraphNode<DecisionSpec>[]
  issues: GraphNode<IssueData>[]
  incidents: GraphNode[]
  releases: GraphNode<ReleaseData>[]
  lessons: GraphNode<LessonData>[]
  /** For a released command-line product: the line that runs it from any folder. */
  command: string | null
  changes: GraphNode[]
  runs: Run[]
  sessions: AgentSession[]
  liveUrl: string | null
  usage: { costUsd: number; inputTokens: number; outputTokens: number; byRole: { role: Role; costUsd: number; sessions: number }[] }
  /** Names only; values never leave the server. */
  secrets: string[]
  hasDesign: boolean
  repoPath: string
}
/** What a line of code can do harm to. */
export type Harm = 'access' | 'stored' | 'outside' | 'relied' | 'behaviour' | 'looks' | 'words'
export type Level = 'low' | 'medium' | 'high'
/** What a release may do by itself: always, when every line that touches it was tried, or never without the owner. */
export type Goes = 'always' | 'proven' | 'ask'
/** Where the owner wants to be asked. The first three count for products that are made together with the owner. */
export interface Policy {
  questions: boolean
  plan: boolean
  design: boolean
  release: Partial<Record<Harm, Goes>>
}
/** A rule for all work in all products. `caught`: how often a reviewer held work back because it broke the rule. */
export interface Rule {
  id: string
  title: string
  text: string
  by: 'owner' | 'learned'
  from: string | null
  at: number | null
  caught: number
  last: { project: string; what: string } | null
}
/** One part of how products are made here, with what it has done so far. */
export interface Station {
  id: 'understand' | 'promise' | 'design' | 'build' | 'try' | 'review' | 'release' | 'watch'
  times: number
  seconds: number
  costUsd: number
  models: string[]
  caught: number
  /** What the owner added to it, as it holds now. */ own: string | null
}
/** One wording of a step, and what happened while it held. The first is the factory's own, with nothing added. */
export interface Wording {
  text: string
  at: number | null
  until: number | null
  times: number
  seconds: number
  costUsd: number
  /** How often work was sent back in that time. */ back: number
}
export interface StationDetail {
  id: Station['id']
  roles: {
    role: Role
    model: string
    why: string
    says: string
    /** Who gets light, usual and heavy work, and how often it was right the first time. */ fits: {
      weight: 'light' | 'usual' | 'heavy'
      model: string
      tried: number
      held: number
    }[]
  }[]
  wordings: Wording[]
}
/** A step the owner put into the way everything goes. `at`: on the plan before anything is built, beside the reading of each piece of work, or last before a release. `when`: only for changes that touch one of these; empty means always. `over`: only when more lines than that change; 0 means any size. */
export interface OwnStep {
  id: string
  name: string
  text: string
  at: 'plan' | 'work' | 'release'
  when: Harm[]
  over: number
  /** Whether what it finds sends the work back, or is only written down. */ stops: boolean
}
/** All of the owner's steps as they were from a moment on. */
export interface Way {
  at: number
  steps: OwnStep[]
}
/** What somebody asked for in their own words, as a way that can be looked at. Nothing of it holds yet. */
export interface WayDraft {
  steps: OwnStep[]
  policy: Policy
  /** What was understood, or why nothing could be done. */ said: string
}
/** How the models are paid for: with a key of the owner, or through whoever is signed in to Claude Code. */
export interface Account {
  pays: 'key' | 'plan'
  /** The last four characters of the key. */ ends: string | null
  from: 'here' | 'environment' | null
  /** Whether keys and secrets lie encrypted on this computer. */ sealed: boolean
  /** Model use at list prices. */ today: number
  month: number
  limits: Limits
  /** Stays awake while agents work, when plugged in. */ awake: boolean
}
/** The most that agents may use, at list prices. Null: no limit. */
export interface Limits {
  day: number | null
  /** One piece of work: a change, or a first version. */ work: number | null
}
export interface Practice {
  ways: Way[]
  /** What each of the owner's steps did so far. */ looked: Record<string, { times: number; found: number; stopped: number; last: string }>
  policy: Policy
  stations: Station[]
  rules: Rule[]
  proposals: number
  products: number
}
/** A version that waits for the owner's yes, running for them to use on a copy of the data. */
export interface Rehearsal {
  commit: string
  url: string
  until: number
}
/** One decision that only the owner can make, ready to be made: what is asked, why, and what is recommended. */
export interface Ask {
  /** Who asks, and the work that cannot go on without an answer. */
  by: string
  holds: { what: string; words: string } | null
  id: string
  project: string
  kind: 'question' | 'blueprint' | 'design' | 'release' | 'failed' | 'incident' | 'rule' | 'proposal'
  since: number
  title: string
  why: string
  points: string[]
  choices: { id: string; label: string; /** What happens then. */ then?: string }[]
  recommended: string | null
  /** Why that is recommended, or why nothing is. */ because?: string
  /** What speaks against it, or is not known: said wherever the answer is given. */ doubts?: string[]
  /** The same in a few words, for one line. */ doubt?: string
  /** The change it is about, whose evidence is shown beside it. */ change?: string
  /** What can be written instead of choosing, when that is possible. */
  own: string | null
  /** Whose decision it is, when somebody said so. The owner has no name here. */ with?: { id: string; name: string | null }
  /** Where to look at the thing itself. */
  see: { view: 'product' | 'design' | 'operate' | 'changes'; at: string | null; label: string } | null
}
/** `tried`: how many of the lines ran while a promise was tried; null where that cannot be seen. */
export interface RiskArea {
  harm: Harm
  level: Level
  lines: number
  removed: number
  tried: number | null
  files: string[]
  promises: string[]
  /** Planted faults in these lines that no check noticed. */ missed: number
  /** What is different there, in the words of who read it. */ how?: string[]
}
export interface ReadFirst {
  file: string
  added: number
  removed: number
  level: Level
  harms: Harm[]
  lines: number
  tried: number | null
  /** Lines that never ran, as "3-9,12". */ untried: string
  /** One letter for each line that does something, in their order: r ran, n never ran, u unknown. */ marks: string
  missed: number
}
/** All there is to know about one change, for whoever has to stand behind it. */
/** One moment of a trial: what the check did, what came back, and what it looked at then. */
export interface Trial {
  step: ReelStep | null
  frame: string | null
  says: string
  /** What was found where it was decided, and what should have been. */ saw?: string
  wanted?: string
}
/** Kept with a change: how the version before it did in the checks of what is new. */
export interface Was {
  version: number
  claims: Record<
    string,
    {
      pass: boolean
      at: number
      step: ReelStep | null
      frame: string | null
      says: string
      saw?: string
      wanted?: string
      /** Everything that was asked for this one statement. */ asked?: ReelStep[]
    }
  >
}
/** A change shown: the same walk through the product without it and with it. Written by somebody who did not build it. */
export interface Shown {
  version: number
  says: string
  before: { says: string; frame: string | null; step: ReelStep | null }
  after: Shown['before']
  /** How many pages were compared on both versions, and those that are not the same. */ round?: {
    looked: number
    pages: {
      path: string
      title: string
      before: string
      after: string
      /** The page the walk ended on, which is what the pictures of the walk show. */ end?: true
    }[]
  }
}
/** One turn of what was said about a change. */
export interface Said {
  by: 'owner' | 'reviewer'
  text: string
  at: number
  /** What to ask for, when something should change because of it. */ wish?: string
}
export interface ChangeReport {
  /** What the owner asked about it, with the answers. The last one may still be looked into. */
  talk: Said[]
  answering: boolean
  shown: Shown | null
  id: string
  title: string
  request: string
  status: string
  asked: number
  delivered: number | null
  run: string | null
  /** The release that brought it, when there is one. */
  version: number | null
  release: string | null
  commits: string[]
  seconds: number | null
  costUsd: number
  risk: { level: Level; areas: RiskArea[]; reading: ReadFirst[] } | null
  /** The commit whose promises were followed into the code, and whether that is going on now. */
  followed: string | null
  following: boolean
  promises: {
    id: string
    title: string
    name: string | null
    state: ClaimState
    /** Promised for the first time; otherwise an older promise that this change rewords. */ fresh: boolean
  }[]
  /** Promises from before that were tried again with this change, and held. */
  kept: number
  /** Why it stopped, when nobody goes on with it. */
  stopped: { run: string; why: string; points: string[]; /** How often it was handed in and sent back. */ tried: number } | null
  /** It is in the code, and no released version has it yet. */
  unreleased: boolean
  /** Promises that commits of others had undone before it. It leaves them alone. */
  undone: { id: string; title: string }[]
  /** The last picture of the same check before and after. */
  pairs: { claim: string; title: string; before: string; after: string }[]
  /** The checks of what is new, tried on the version from before as well, and which one that was. */
  was: number | null
  firsts: {
    claim: string
    title: string
    was: Trial
    now: Trial
    /** It held before too, so the change did not bring it. */ already: boolean
  }[]
  /** Lines worth reading as they stand, with those that never ran marked. */
  gaps: { file: string; lines: { n: number; text: string; dark: boolean }[] }[]
  decisions: DecisionSpec[]
  caught: Caught[]
  agents: { role: Role; model: string; sessions: number; costUsd: number }[]
}
export interface ClaimTrace {
  claim: GraphNode
  state: ClaimState
  capability: string
  tasks: GraphNode<TaskData>[]
  files: string[]
  checkSource: string | null
  evidence: (Evidence & { stale: boolean })[]
  releases: string[]
}
export interface DesignView {
  version: number
  tokens: DesignToken[]
  note: string
  /** Page to frame. It has its own content policy, an opaque origin and the inspector built in. */
  url: string
  versions: { version: number; note: string; ts: number; author: string; url: string }[]
  approved: boolean
  /** What happened to people who did not know the product when they tried it. */
  tried?: DesignTried
}
export interface DesignTried {
  version: number
  at: number
  people: {
    id: string
    who: string
    goals: { goal: string; reached: boolean; way: string; unsure: string }[]
    troubles: { where: string; what: string; weight: 'stops' | 'slows' | 'jars' }[]
  }[]
}
export interface DesignToken {
  name: string
  value: string
  kind: 'color' | 'size' | 'font' | 'other'
}
/** One direct manipulation: CSS properties for the element carrying data-fid, and optionally its text. */
export interface DesignEdit {
  fid: string
  styles: Record<string, string>
  text?: string
}
/** Whoever did something: the owner, somebody whose name is on a commit or an issue, an agent, or the factory itself. */
export interface FlowWho {
  kind: 'you' | 'person' | 'agent' | 'factory'
  name: string
  role?: Role
}
/** One piece of work from the wish to its release. `now`: who works on it at this moment. */
export interface FlowLine {
  id: string
  title: string
  from: number
  to: number | null
  state: 'open' | 'waiting' | 'stopped' | 'done'
  now: { role: Role; says: string; session: string } | null
}
/** `line`: null for what went straight into the product. */
export interface FlowRow {
  at: number
  line: string | null
  kind: 'asked' | 'worked' | 'back' | 'released' | 'committed'
  who: FlowWho
  what: string
  session: string | null
  commit: string | null
  /** How long whoever did it was at it, in ms. */ took?: number
}
export interface Flow {
  now: number
  waiting: { ask: Ask; line: string | null }[]
  lines: FlowLine[]
  rows: FlowRow[]
  /** How many older ones are not shown. */ more: number
  people: string[]
}
export interface Commit {
  sha: string
  ts: number
  author: string
  subject: string
  files: number
}
