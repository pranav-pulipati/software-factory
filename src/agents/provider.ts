import { validate, type Schema } from './schema.ts'

/** A capability the factory lends to one agent for one session. */
export interface Tool {
  name: string
  description: string
  input: Schema
  /** From an outside server, which validates its own input. */
  foreign?: boolean
  run(args: any, signal: AbortSignal): Promise<{ text: string; imagePng?: Buffer; images?: Buffer[] }>
}
export interface AgentRequest {
  model: string
  effort: 'low' | 'medium' | 'high'
  system: string
  prompt: string
  /** The only directory the agent's file tools can reach. */
  cwd: string
  files: 'none' | 'read' | 'write'
  web: boolean
  tools: Tool[]
  schema?: Schema
  /** What is wrong with a result beyond its shape. The agent corrects it in the same session, where it still has the context. */
  check?(output: any): string[]
  timeoutMs: number
  signal: AbortSignal
  /** Stay after the result, with everything it knows, so that it can be asked again. A provider that cannot do that ignores it. */
  stay?: boolean
  /** Messages the owner sends while the agent works. The provider takes them at its next step. */
  inbox?: Inbox
  /** Lets the agent go on after an interruption. `going` is said instead of the prompt if what was said before is still there. */
  conversation?: {
    id: string
    going?: string
    /** What it has cost so far. Claude Code counts a conversation from its beginning. */ paid?: number
    /** Where it was said, when that is another folder: somebody goes on in a new part of the work. */ from?: string
    /** Keep what was said for whoever goes on with it. */ keep?: boolean
  }
  onActivity(line: string): void
  /** What it had used when it was stopped from outside. */
  onStopped?(usage: { inputTokens: number; outputTokens: number; costUsd: number }): void
  onCapacity(c: Capacity): void
}
export interface AgentResult {
  output: any
  text: string
  inputTokens: number
  outputTokens: number
  costUsd: number
  stays?: Stays
}
/** An agent that has answered and is still there. What it answers next counts only what was used since. */
export interface Stays {
  ask(text: string, timeoutMs: number, signal: AbortSignal): Promise<AgentResult>
  end(): void
}
export interface Capacity {
  fiveHour: number
  sevenDay: number
  resetsAt: number
  at: number
}
export class Inbox {
  #waiting: string[] = []
  #deliver: ((text: string) => void) | null = null
  /** From the owner, whose word goes before the agent's instructions. */
  send(text: string) {
    this.tell(fromOwner(text))
  }
  /** From the factory itself: something the agent was told to expect. */
  tell(text: string) {
    if (this.#deliver) this.#deliver(text)
    else this.#waiting.push(text)
  }
  /** Everything so far, and from now on each message as it arrives. */
  listen(deliver: (text: string) => void) {
    this.#deliver = deliver
    this.#waiting.splice(0).forEach(deliver)
  }
  take() {
    return this.#waiting.splice(0)
  }
  /** How hard the agent thinks from its next step on. False where its provider cannot change that. */
  level: (effort: string) => boolean = () => false
  /** More is known about the task than when the agent began, or its work was sent back. */
  learn: (more: 'refused' | { careful?: boolean; promises?: number }) => void = () => {}
  /** What an independent look first said about the work, if it was looked at. */
  verdict?: boolean
}
export const fromOwner = (text: string) =>
  `The owner of the product writes, while you work. This has priority over your instructions where they differ, except that you still finish with a complete result:\n\n${text}`
/** How often a result may go back to the agent that made it. */
export const CORRECTIONS = 2
export const toCorrect = (problems: string[]) =>
  `Your result was not accepted:\n${problems
    .slice(0, 20)
    .map((p) => `- ${p}`)
    .join('\n')}\n\nCorrect these and return the complete result again.`
/** What is wrong with a result: its shape first, then what only the caller can judge. Never throws, so a strange result cannot take the factory down. */
export function wrongWith(r: Pick<AgentRequest, 'schema' | 'check'>, output: unknown): string[] {
  const shape = r.schema ? validate(r.schema, output) : []
  if (shape.length) return shape
  try {
    return r.check?.(output) ?? []
  } catch (e: any) {
    return [`it could not be examined: ${e?.message ?? e}`]
  }
}
export interface Provider {
  name: string
  capabilities: {
    web: boolean
    images: boolean
    /** Keeps what was said, so that an agent can go on after an interruption. */ resumes?: boolean
  }
  run(r: AgentRequest): Promise<AgentResult>
}
/** What no connection looks like. The work is not at fault, so it waits and goes on instead of being given up. */
export const NO_CONNECTION = 'No connection to the model'
export const isOffline = (text: string) =>
  /can't reach the api server|connection error|fetch failed|socket hang up|\b(EAI_AGAIN|ENOTFOUND|ECONNRESET|ECONNREFUSED|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ETIMEDOUT)\b/i.test(
    text,
  )
/** The provider refuses more work until `until`. Not a failure of the task. */
export class CapacityError extends Error {
  override name = 'CapacityError'
  until: number
  usage: Omit<AgentResult, 'output' | 'text'>
  constructor(message: string, until: number, usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }) {
    super(message)
    this.until = until
    this.usage = usage
  }
}
/** The agent ran but did not finish. Usage is still reported so that cost stays truthful. */
export class AgentError extends Error {
  override name = 'AgentError'
  usage: Omit<AgentResult, 'output' | 'text'>
  constructor(message: string, usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }) {
    super(message)
    this.usage = usage
  }
}
