import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Broker } from './broker.ts'
import {
  AgentError,
  CapacityError,
  isOffline,
  NO_CONNECTION,
  CORRECTIONS,
  wrongWith,
  toCorrect,
  type AgentRequest,
  type AgentResult,
  type Provider,
  type Stays,
} from './provider.ts'

/** What a tool call looks like in the activity feed. */
const describe = (name: string, i: any): string => {
  const file = String(i?.file_path ?? i?.path ?? '')
    .split('/')
    .slice(-2)
    .join('/')
  switch (name) {
    case 'Read':
      return `Read ${file}`
    case 'Write':
      return `Wrote ${file}`
    case 'Edit':
      return `Edited ${file}`
    case 'Glob':
    case 'Grep':
      return `Searched for ${i?.pattern}`
    case 'WebSearch':
      return `Searched the web: ${i?.query}`
    case 'WebFetch':
      return `Read ${i?.url}`
    case 'mcp__factory__run':
      return `Ran ${String(i?.command).slice(0, 300)}`
    case 'mcp__factory__clean_build':
      return 'Building and testing it from a clean checkout'
    case 'mcp__factory__screenshot':
      return `Looked at ${
        i?.pictures
          ?.map((x: any) => x.target)
          .filter((x: string, n: number, all: string[]) => all.indexOf(x) === n)
          .join(', ') || 'the prototype'
      }`
    case 'mcp__factory__change': {
      const f = [...new Set<string>((i?.edits ?? []).map((e: any) => String(e?.file).split('/').slice(-2).join('/')))]
      return `Edited ${f.slice(0, 4).join(', ')}${f.length > 4 ? ` and ${f.length - 4} more` : ''}${i?.run ? `, then ran ${String(i.run).slice(0, 200)}` : ''}`
    }
    case 'mcp__factory__hand_in':
      return 'Waiting for the tests and the reviewer'
    case 'mcp__factory__promise':
      return 'Wrote down what the change promises'
    case 'mcp__factory__write_checks':
      return `Wrote and tried ${i?.checks?.length ?? 0} checks`
    case 'mcp__factory__guide':
      return `Read the guide ${i?.name}`
    case 'mcp__factory__try_check':
      return `Tried the check for ${String(i?.claim).replaceAll('-', ' ')}`
    default:
      return `${name.replace('mcp__factory__', '')} ${JSON.stringify(i ?? {}).slice(0, 160)}`
  }
}

/** The text of a tool's answer, which comes as one string or in parts. */
const plain = (x: unknown) =>
  (Array.isArray(x) ? x.map((y) => y?.text ?? '').join(' ') : String(x ?? ''))
    .replace(/<\/?tool_use_error>/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Where Claude Code keeps what was said in a session. */
const kept = (cwd: string, id: string) =>
  join(
    process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'),
    'projects',
    realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, '-'),
    `${id}.jsonl`,
  )
/** What an agent reads is kept for five minutes at a time, renewed with every step. Keeping it for an hour costs more than reading a rare one again. */
const SETTINGS = JSON.stringify({ promptCacheTtl: '5m' })
/** Dollars for a million tokens: read, kept for later, read again, written. Claude Code says what a session cost only when it ends by itself; one that was cut off is worked out from this. */
const PRICES: [RegExp, number, number, number, number][] = [
  [/opus/, 4, 5, 0.2, 20],
  [/sonnet/, 2, 2.5, 0.1, 10],
  [/haiku/, 0.1, 0.125, 0.01, 0.5],
]
const priceOf = (model: string, u: any) => {
  const p = PRICES.find(([m]) => m.test(model))
  return p
    ? ((p[1] === 0.1 && (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) > 100_000 ? 5 : 1) *
        ((u.input_tokens ?? 0) * p[1] +
          (u.cache_creation_input_tokens ?? 0) * p[2] +
          (u.cache_read_input_tokens ?? 0) * p[3] +
          (u.output_tokens ?? 0) * p[4])) /
        1e6
    : 0
}

/**
 * Claude Code in restricted mode: file tools confined to the workspace, no shell, no user settings,
 * hooks, plugins or memory. Commands are possible only through the broker's `run` tool.
 */
export class ClaudeProvider implements Provider {
  name = 'claude'
  capabilities = { web: true, images: true, resumes: true }
  #broker: Broker
  #patience: number
  /** The owner's own key, when they gave one. It goes before a sign-in. */ #key: () => string | undefined
  constructor(broker: Broker, patience = 300_000, key: () => string | undefined = () => undefined) {
    this.#broker = broker
    this.#key = key
    this.#patience = patience
  }

  async run(r: AgentRequest): Promise<AgentResult> {
    const dir = mkdtempSync(join(tmpdir(), 'factory-agent-'))
    const grant = this.#broker.grant(r.tools, r.signal)
    const gone = () => {
      grant.revoke()
      rmSync(dir, { recursive: true, force: true })
    }
    const talk = r.conversation
    if (talk?.from && existsSync(talk.from) && !existsSync(kept(r.cwd, talk.id)) && existsSync(kept(talk.from, talk.id))) {
      mkdirSync(dirname(kept(r.cwd, talk.id)), { recursive: true })
      renameSync(kept(talk.from, talk.id), kept(r.cwd, talk.id))
    }
    const before = talk?.going !== undefined && existsSync(kept(r.cwd, talk.id))
    const builtin = [
      ...(r.files === 'none' ? [] : ['Read', 'Glob', 'Grep']),
      ...(r.files === 'write' ? ['Edit', 'Write'] : []),
      ...(r.web ? ['WebSearch', 'WebFetch'] : []),
    ]
    try {
      writeFileSync(join(dir, 'mcp.json'), JSON.stringify(r.tools.length ? grant.config : { mcpServers: {} }), { mode: 0o600 })
      const args = [
        '-p',
        '--restricted',
        '--setting-sources',
        '',
        '--settings',
        SETTINGS,
        '--strict-mcp-config',
        '--mcp-config',
        join(dir, 'mcp.json'),
        '--tools',
        builtin.join(','),
        '--disable-slash-commands',
        ...(!talk ? ['--no-session-persistence'] : [before ? '--resume' : '--session-id', talk.id]),
        '--permission-mode',
        r.files === 'write' ? 'acceptEdits' : 'default',
        '--model',
        r.model,
        '--effort',
        r.effort,
        '--system-prompt',
        r.system,
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--replay-user-messages',
        '--include-partial-messages',
        '--verbose',
      ]
      const allowed = [...builtin, ...(r.tools.length ? ['mcp__factory'] : [])]
      if (allowed.length) args.push('--allowedTools', allowed.join(','))
      if (r.schema) args.push('--json-schema', JSON.stringify(r.schema))
      // Judging a whole product, or waiting for its design, takes longer than the five minutes Claude Code allows a tool to be silent.
      const env: NodeJS.ProcessEnv = {
        MCP_TOOL_TIMEOUT: '3600000',
        CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '0',
        CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0',
      }
      // An allowlist, so host secrets do not reach the agent. CLAUDECODE is kept so that nesting inside another session stays visible.
      for (const k of [
        'CLAUDECODE',
        'HOME',
        'PATH',
        'USER',
        'LANG',
        'XDG_RUNTIME_DIR',
        'DBUS_SESSION_BUS_ADDRESS',
        'ANTHROPIC_API_KEY',
        'CLAUDE_CONFIG_DIR',
      ])
        if (process.env[k]) env[k] = process.env[k]
      const key = this.#key()
      if (key) env.ANTHROPIC_API_KEY = key
      return await this.#spawn(
        args,
        env,
        before ? { ...r, prompt: talk!.going! } : { ...r, conversation: talk && { id: talk.id, ...(talk.keep ? { keep: true } : {}) } },
        gone,
      ) // one that stays keeps its tools until it is dismissed
    } catch (e) {
      gone()
      throw e
    }
  }

  #spawn(args: string[], env: NodeJS.ProcessEnv, r: AgentRequest, gone: () => void) {
    const child = spawn('claude', args, { cwd: r.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let result: any,
      errors = '',
      limited = 0,
      timedOut = false,
      corrections = 0,
      minutes = 0,
      signal = r.signal,
      timer: NodeJS.Timeout | undefined,
      closed = false
    let turn: { ok(r: AgentResult): void; no(e: unknown): void } | null = null
    // The session adds its cost up, and counts tokens for each turn anew.
    const paid = r.conversation?.going !== undefined ? (r.conversation.paid ?? 0) : 0
    let spent = 0,
      later = false,
      tokens = { inputTokens: 0, outputTokens: 0 }
    // What the answers since the last account used, for the case that no account follows.
    let seen = { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      model = r.model,
      wrote = 0
    // Input stays open so that the owner can write to a working agent. A message counts as taken when it is echoed back.
    let sent = 0,
      taken = 0
    // Whatever the model does arrives in pieces every second or so. Nothing for minutes, with no tool at work, means that nobody is there any more.
    let heard = Date.now(),
      silent = false,
      input = '',
      writing: string | null = null
    const writes = new Map<string, string>(),
      atWork = new Set<string>(),
      watch = setInterval(
        () => {
          if (turn && !atWork.size && Date.now() - heard > this.#patience) {
            silent = true
            stop()
          }
        },
        Math.min(15_000, this.#patience / 2),
      )
    watch.unref()
    const say = (text: string) => {
      sent++
      child.stdin.write(
        JSON.stringify({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' }) + '\n',
      )
    }
    const stop = () => {
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3000).unref()
    }
    const usage = () => ({
      inputTokens: tokens.inputTokens + seen.inputTokens,
      outputTokens: tokens.outputTokens + seen.outputTokens,
      costUsd: Math.max(0, (result?.total_cost_usd ?? spent) - spent) + seen.costUsd,
    })
    const settle = (how: (t: NonNullable<typeof turn>) => void) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      const t = turn
      turn = null
      if (t) how(t)
    }
    const ask = (text: string, timeoutMs: number, by: AbortSignal) =>
      new Promise<AgentResult>((ok, no) => {
        if (closed) return no(new AgentError('The agent is gone'))
        turn = { ok, no }
        heard = Date.now()
        minutes = Math.round(timeoutMs / 60000)
        signal = by
        corrections = 0
        spent = result?.total_cost_usd ?? paid
        tokens = { inputTokens: 0, outputTokens: 0 }
        result = undefined
        timer = setTimeout(() => {
          timedOut = true
          stop()
        }, timeoutMs)
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
        say(text)
      })
    const stays: Stays = {
      ask,
      end: () => {
        if (!closed) {
          child.stdin.end()
          setTimeout(stop, 5000).unref()
        }
      },
    }
    child.stdin.on('error', () => {})
    child.stderr.on('data', (b) => {
      errors = (errors + b).slice(-2000)
    })
    createInterface({ input: child.stdout }).on('line', (line) => {
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      heard = Date.now()
      if (m.type === 'stream_event') {
        // One answer can hold a whole product. Which file it is at is said while it is being written.
        const e = m.event ?? {},
          u =
            e.type === 'message_start'
              ? e.message?.usage
              : e.type === 'message_delta'
                ? { output_tokens: Math.max(0, (e.usage?.output_tokens ?? 0) - wrote) }
                : undefined
        if (e.type === 'message_start') {
          model = e.message?.model ?? model
          wrote = 0
        }
        if (u) {
          wrote += u.output_tokens ?? 0
          seen = {
            inputTokens: seen.inputTokens + (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
            outputTokens: seen.outputTokens + (u.output_tokens ?? 0),
            costUsd: seen.costUsd + priceOf(model, u),
          }
        }
        if (e.type === 'content_block_start') {
          input = ''
          writing = /^(Write|Edit|mcp__factory__change)$/.test(e.content_block?.name ?? '') ? '' : null
        }
        if (writing === null || e.delta?.type !== 'input_json_delta') return
        input += e.delta.partial_json ?? ''
        let end = Math.max(0, input.length - 400)
        for (const x of input.matchAll(/"(?:file|file_path|path)"\s*:\s*"([^"\\]+)"/g)) {
          end = x.index + x[0].length
          if (x[1] !== writing) {
            writing = x[1]!
            r.onActivity(`Writing ${relative(r.cwd, resolve(r.cwd, writing))}`)
          }
        }
        input = input.slice(end)
        return
      }
      for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
        if (b.type === 'tool_use') atWork.add(b.id)
        if (b.type === 'tool_result') {
          atWork.delete(b.tool_use_id)
          // A file counts as written once it is. Said any earlier, the record would name writes that were refused.
          const did = writes.get(b.tool_use_id)
          writes.delete(b.tool_use_id)
          if (did)
            r.onActivity(
              b.is_error
                ? `${did.replace(/^(Wrote|Edited) /, 'Could not write ')}: ${plain(b.content).slice(0, 200)}`.replace(/: $/, '')
                : did,
            )
        }
      }
      if (m.type === 'user' && m.isReplay) taken++
      if (m.type === 'assistant')
        for (const b of m.message?.content ?? []) {
          if (b.type === 'tool_use' && b.name !== 'StructuredOutput') {
            if (b.name === 'Write' || b.name === 'Edit') writes.set(b.id, describe(b.name, b.input))
            else r.onActivity(describe(b.name, b.input))
          }
          if (b.type === 'text' && b.text.trim()) r.onActivity(b.text.trim().slice(0, 600))
        }
      if (m.type === 'rate_limit_event') {
        const i = m.rate_limit_info,
          w = i.unifiedWindows ?? {}
        r.onCapacity({
          fiveHour: w.five_hour?.utilization ?? 0,
          sevenDay: w.seven_day?.utilization ?? 0,
          resetsAt: (i.resetsAt ?? 0) * 1000,
          at: Date.now(),
        })
        if (i.status === 'rejected') limited = (i.resetsAt ?? Date.now() / 1000 + 900) * 1000
      }
      if (m.type === 'result') {
        result = m
        seen = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
        const u = m.usage ?? {}
        tokens = {
          inputTokens: tokens.inputTokens + (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
          outputTokens: tokens.outputTokens + (u.output_tokens ?? 0),
        }
        if (taken < sent && !m.is_error) return // a message arrived at the very end: another turn follows
        const wrong = !m.is_error && m.structured_output !== undefined && corrections < CORRECTIONS ? wrongWith(r, m.structured_output) : []
        if (wrong.length) {
          corrections++
          r.onActivity(`Correcting the result: ${wrong.slice(0, 5).join('; ')}`)
          say(toCorrect(wrong))
          return
        }
        if (r.stay && !m.is_error && m.subtype === 'success' && (!r.schema || m.structured_output !== undefined))
          settle((t) => t.ok({ output: m.structured_output, text: String(m.result ?? ''), ...usage(), stays }))
        else stays.end()
      }
    })
    child.on('error', (e) => {
      closed = true
      gone()
      settle((t) => t.no(new AgentError(`Could not start Claude Code: ${e.message}`)))
    })
    child.on('close', (code) => {
      closed = true
      clearInterval(watch)
      gone()
      settle((t) => {
        if (signal.aborted) {
          later = true
          r.onStopped?.(usage())
          return t.no(signal.reason)
        }
        const text = String(result?.result ?? ''),
          failed = !result || result.is_error || result.subtype !== 'success'
        if (failed && (limited || /usage limit|hit your limit|rate.?limit|overloaded|\b(429|529)\b/i.test(text + errors))) {
          later = true
          return t.no(new CapacityError(text || 'Provider limit reached', limited || Date.now() + 5 * 60000, usage()))
        }
        if (failed && isOffline(text || errors)) {
          later = true
          return t.no(new CapacityError(NO_CONNECTION, Date.now() + 15_000, usage()))
        }
        if (silent) {
          later = true
          return t.no(new CapacityError('The model stopped answering', Date.now() + 5000, usage()))
        }
        if (timedOut) return t.no(new AgentError(`The agent did not finish within ${minutes} minutes`, usage()))
        if (failed)
          return t.no(new AgentError(text || errors || `Claude Code exited with ${code} (${result?.subtype ?? 'no result'})`, usage()))
        if (r.schema && result.structured_output === undefined)
          return t.no(new AgentError('The agent returned no structured output', usage()))
        later = r.conversation?.keep === true
        t.ok({ output: result.structured_output, text, ...usage() })
      })
      // Only what somebody will go on with is worth keeping.
      if (r.conversation && !later)
        try {
          rmSync(kept(r.cwd, r.conversation.id), { force: true })
        } catch {}
    })
    const first = ask(r.prompt, r.timeoutMs, r.signal)
    if (r.inbox)
      r.inbox.level = (effortLevel) => {
        if (child.stdin.writableEnded || !turn) return false
        child.stdin.write(
          JSON.stringify({
            type: 'control_request',
            request_id: randomUUID(),
            request: { subtype: 'apply_flag_settings', settings: { effortLevel } },
          }) + '\n',
        )
        return true
      }
    r.inbox?.listen((t) => {
      if (!child.stdin.writableEnded && turn) say(t)
    })
    return first
  }
}
