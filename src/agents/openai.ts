import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { confine } from '../sandbox/confine.ts'
import { callTool } from './broker.ts'
import {
  AgentError,
  CapacityError,
  NO_CONNECTION,
  CORRECTIONS,
  wrongWith,
  type AgentRequest,
  type AgentResult,
  type Provider,
  type Tool,
} from './provider.ts'
import { obj, str, validate } from './schema.ts'

export function fileTools(root: string, write: boolean): Tool[] {
  const walk = (d: string, out: string[] = []): string[] => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (['.git', 'node_modules', '__pycache__', 'target', '.venv'].includes(f.name) || out.length > 400) continue
      const p = join(d, f.name)
      if (f.isDirectory()) walk(p, out)
      else out.push(relative(root, p))
    }
    return out
  }
  const tools: Tool[] = [
    {
      name: 'list_files',
      description: 'List every file in the workspace.',
      input: obj({}),
      run: async () => ({ text: walk(root).join('\n') || '(empty)' }),
    },
    {
      name: 'read_file',
      description: 'Read a file.',
      input: obj({ path: str() }),
      run: async (a) => {
        const p = confine(root, a.path)
        if (statSync(p).size > 200000) throw new Error('file is too large')
        return { text: readFileSync(p, 'utf8') }
      },
    },
  ]
  if (write)
    tools.push(
      {
        name: 'write_file',
        description: 'Create or replace a whole file.',
        input: obj({ path: str(), content: str() }),
        run: async (a) => {
          const p = confine(root, a.path)
          mkdirSync(dirname(p), { recursive: true })
          writeFileSync(p, a.content)
          return { text: 'written' }
        },
      },
      {
        name: 'edit_file',
        description: 'Replace one exact, unique piece of text in a file.',
        input: obj({ path: str(), old: str(), new: str() }),
        run: async (a) => {
          const p = confine(root, a.path),
            t = readFileSync(p, 'utf8'),
            n = t.split(a.old).length - 1
          if (n !== 1) throw new Error(`the old text occurs ${n} times; it must occur once`)
          writeFileSync(
            p,
            t.replace(a.old, () => a.new),
          )
          return { text: 'edited' }
        },
      },
    )
  return tools
}

export interface OpenAIOptions {
  name: string
  baseUrl: string
  apiKey?: string
  pricePerMTok?: { input: number; output: number }
  maxTurns?: number
}

/** A compact tool loop for any OpenAI-compatible endpoint: OpenAI, Gemini, Ollama, llama.cpp, vLLM. */
export class OpenAIProvider implements Provider {
  name: string
  capabilities = { web: false, images: false }
  #o: OpenAIOptions
  constructor(o: OpenAIOptions) {
    this.name = o.name
    this.#o = o
  }

  async run(r: AgentRequest): Promise<AgentResult> {
    if (r.web) throw new AgentError(`${this.name} cannot search the web; choose another provider for this role`)
    const finish: Tool | undefined = r.schema && {
      name: 'finish',
      description: 'Return the final result. Call this exactly once, when the work is complete.',
      input: r.schema,
      run: async () => ({ text: 'ok' }),
    }
    const tools = [...(r.files === 'none' ? [] : fileTools(r.cwd, r.files === 'write')), ...r.tools, ...(finish ? [finish] : [])]
    const messages: any[] = [
      { role: 'system', content: r.system + (finish ? '\nWhen done, call the `finish` tool with the result.' : '') },
      { role: 'user', content: r.prompt },
    ]
    const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
    const signal = AbortSignal.any([r.signal, AbortSignal.timeout(r.timeoutMs)])
    let corrections = 0
    let idle = 0 // turns in a row without a tool call; small models often write the call as text instead
    const inbox = r.inbox
    for (let turn = 0; turn < (this.#o.maxTurns ?? 80); turn++) {
      for (const t of inbox?.take() ?? []) messages.push({ role: 'user', content: t })
      const res = await fetch(`${this.#o.baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...(this.#o.apiKey ? { authorization: `Bearer ${this.#o.apiKey}` } : {}) },
        body: JSON.stringify({
          model: r.model,
          messages,
          ...(idle >= 2
            ? { response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: r.schema } } }
            : tools.length
              ? {
                  tools: tools.map((t) => ({
                    type: 'function',
                    function: { name: t.name, description: t.description, parameters: t.input },
                  })),
                }
              : {}),
        }),
      }).catch((e) => {
        r.signal.throwIfAborted()
        // A refused connection is a server that was never started, which waiting does not mend.
        if (/^(EAI_AGAIN|ECONNRESET|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ETIMEDOUT)$/.test(e.cause?.code ?? ''))
          throw new CapacityError(NO_CONNECTION, Date.now() + 15_000, usage)
        throw new AgentError(`${this.name}: ${e.message}`, usage)
      })
      if (res.status === 429 || res.status === 503)
        throw new CapacityError(`${this.name} is out of capacity`, Date.now() + (Number(res.headers.get('retry-after')) || 60) * 1000)
      if (!res.ok) throw new AgentError(`${this.name} answered ${res.status}: ${(await res.text()).slice(0, 500)}`, usage)
      const body: any = await res.json()
      const m = body.choices?.[0]?.message
      if (!m) throw new AgentError(`${this.name} returned no message`, usage)
      usage.inputTokens += body.usage?.prompt_tokens ?? 0
      usage.outputTokens += body.usage?.completion_tokens ?? 0
      const price = this.#o.pricePerMTok
      if (price) usage.costUsd = (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1e6
      messages.push(m)
      if (m.content?.trim()) r.onActivity(m.content.trim().slice(0, 600))
      if (!m.tool_calls?.length) {
        if (!r.schema) return { output: undefined, text: m.content ?? '', ...usage }
        if (idle >= 2) {
          let v: unknown
          try {
            v = JSON.parse(m.content)
          } catch {
            v = undefined
          }
          const bad = validate(r.schema, v)
          if (!bad.length) return { output: v, text: '', ...usage }
          if (idle >= 4)
            throw new AgentError(`${this.name} stopped calling tools and gave no valid result: ${bad.slice(0, 3).join('; ')}`, usage)
        }
        messages.push({
          role: 'user',
          content: ++idle < 2 ? 'Continue. When the work is complete, call the `finish` tool.' : 'Give the final result now, as JSON only.',
        })
        continue
      }
      idle = 0
      for (const c of m.tool_calls) {
        let args: any
        try {
          args = JSON.parse(c.function.arguments || '{}')
        } catch {
          args = null
        }
        const tool = tools.find((t) => t.name === c.function.name)
        if (tool && tool === finish) {
          const bad = validate(r.schema!, args)
          if (!bad.length && corrections < CORRECTIONS) {
            bad.push(...wrongWith(r, args))
            if (bad.length) {
              corrections++
              r.onActivity(`Correcting the result: ${bad.slice(0, 5).join('; ')}`)
            }
          }
          if (!bad.length) return { output: args, text: '', ...usage }
          messages.push({ role: 'tool', tool_call_id: c.id, content: `Not accepted: ${bad.slice(0, 10).join('; ')}` })
          continue
        }
        r.onActivity(`${c.function.name} ${JSON.stringify(args).slice(0, 200)}`)
        const out = tool ? await callTool(tool, args, signal) : { text: 'unknown tool' }
        messages.push({ role: 'tool', tool_call_id: c.id, content: out.text.slice(0, 30000) })
      }
    }
    throw new AgentError('The agent used all of its turns without finishing', usage)
  }
}
