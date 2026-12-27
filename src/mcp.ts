import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { ProjectCard, Run } from './kernel/types.ts'
import type { Tool } from './agents/provider.ts'
import { callTool } from './agents/broker.ts'
import { int, obj, str } from './agents/schema.ts'
import { begin, follow, outcome, productAt, working, type Door } from './follow.ts'

const PROTOCOL = '2025-06-18'
/** Most clients give a call a minute. An answer has to be back before that. */
const PATIENCE = 50

/**
 * Lets any agent that speaks MCP, such as Claude Code in a terminal or an editor, hand work to the factory and talk to
 * whoever does it. There is no tool that approves, releases or merges: that stays with the owner.
 */
export function toolsFor(d: Door, folder: string): Tool[] {
  const seen = new Map<string, number>()
  const parse = (work: string) => {
    const [, project, run] = /^([\w-]+)\/([\w-]+)$/.exec(work) ?? []
    if (!project || !run) throw new Error('That is not the id of a piece of work. start gives one')
    return { project, run }
  }
  return [
    {
      name: 'start',
      description:
        "Hand a change of this repository to Factory. Its own engineer builds it in the background, away from the checkout, while others write hidden tests and review it. It ends as a git branch with a record of what was tried. Use it for work that should be proven or that can go on beside the conversation. It starts from the last commit: uncommitted work is not in it. Returns the id of the work; call wait to follow it. Pass on the user's own words, with everything they said about it.",
      input: obj({ request: str('what should change, as the user said it'), folder: str('the repository, if it is not the current one') }, [
        'folder',
      ]),
      run: async (a) => {
        const c = await productAt(d, a.folder || folder)
        if (!c)
          return {
            text: 'Factory does not know this repository yet. Taking it in happens once: it reads the code and tries what it does, which takes 5 to 15 minutes of model use. Ask the user whether they want that; then they run: factory add',
          }
        const w = await begin(d, c.project.id, a.request),
          id = `${c.project.id}/${w.run}`
        seen.set(id, w.after)
        return {
          text: `Started: ${id}${c.project.settings.source?.dirty ? '\nThe checkout has uncommitted changes. They are not part of this work.' : ''}`,
        }
      },
    },
    {
      name: 'wait',
      description:
        'What has happened with a piece of work since the last call, waiting for news for up to 50 seconds. When it is over: the branch, which requirements were tried and hold, what was caught, and which files to read first.',
      input: obj({ work: str('the id that start gave'), seconds: int('how long to wait at most, 1 to 50; 45 is the default') }, [
        'seconds',
      ]),
      run: async (a, signal) => {
        const { project, run } = parse(a.work),
          now: Run | undefined = (await d.api('GET', `/projects/${project}`)).runs.find((x: Run) => x.id === run)
        if (!now) throw new Error('There is no such work')
        if (['done', 'failed', 'cancelled', 'waiting'].includes(now.status)) return { text: await outcome(d, project, run) }
        const news: string[] = [],
          enough = AbortSignal.any([signal, AbortSignal.timeout(Math.min(PATIENCE, Math.max(1, a.seconds ?? 45)) * 1000)])
        if (!seen.has(a.work)) seen.set(a.work, (await d.api('GET', `/projects/${project}/events?limit=1`)).at(-1)?.seq ?? 0)
        try {
          await follow(
            d,
            project,
            run,
            seen.get(a.work)!,
            (text, e) => {
              news.push(text)
              seen.set(a.work, e.seq)
            },
            enough,
          )
          return { text: `${news.slice(-15).join('\n')}\n\n${await outcome(d, project, run)}`.trim() }
        } catch (e) {
          if (!enough.aborted) throw e
          return { text: `${news.slice(-25).join('\n') || 'Nothing new.'}\n\nStill at work. Call wait again.` }
        }
      },
    },
    {
      name: 'tell',
      description: 'Say something to the engineer who works on it, such as a correction or an answer. It is read at the next step.',
      input: obj({ work: str('the id that start gave'), message: str() }),
      run: async (a) => {
        const { project, run } = parse(a.work),
          s = await working(d, project, run)
        if (!s) throw new Error('Nobody is working on it right now')
        await d.api('POST', `/projects/${project}/sessions/${s.id}/message`, { text: a.message })
        return { text: 'Delivered.' }
      },
    },
    {
      name: 'status',
      description: 'All products that Factory looks after: what is going on, and what waits for the owner.',
      input: obj({}),
      run: async () => {
        const all: ProjectCard[] = (await d.api('GET', '/state')).projects.filter((c: ProjectCard) => !c.project.archived)
        return {
          text:
            all
              .map((c) =>
                [
                  `${c.project.id}: ${c.phase}${c.project.settings.source ? `, from ${c.project.settings.source.path}` : ''}`,
                  ...(c.activity ? [`  ${c.activity}`] : []),
                  ...c.attention.map((a) => `  waits for the owner: ${a.title}`),
                ].join('\n'),
              )
              .join('\n') || 'None yet.',
        }
      },
    },
  ]
}

/** One JSON-RPC message a line, as the protocol asks of programs that a client starts. */
export async function serveMcp(tools: Tool[], input: Readable, output: Writable): Promise<void> {
  const send = (x: object) => output.write(JSON.stringify({ jsonrpc: '2.0', ...x }) + '\n'),
    open = new Map<unknown, AbortController>()
  for await (const text of createInterface({ input })) {
    if (!text.trim()) continue
    let m: any
    try {
      m = JSON.parse(text)
    } catch {
      send({ id: null, error: { code: -32700, message: 'not JSON' } })
      continue
    }
    if (m.method === 'notifications/cancelled') open.get(m.params?.requestId)?.abort()
    if (m.id === undefined) continue
    if (m.method === 'initialize')
      send({
        id: m.id,
        result: { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'factory', version: '0.1.0' } },
      })
    else if (m.method === 'ping') send({ id: m.id, result: {} })
    else if (m.method === 'tools/list')
      send({ id: m.id, result: { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) } })
    else if (m.method === 'tools/call') {
      const tool = tools.find((t) => t.name === m.params?.name),
        abort = new AbortController()
      if (!tool) {
        send({ id: m.id, error: { code: -32602, message: 'unknown tool' } })
        continue
      }
      open.set(m.id, abort)
      // Not awaited: a message to the engineer has to get through while another call still waits for news.
      void callTool(tool, m.params.arguments ?? {}, abort.signal).then((r) => {
        open.delete(m.id)
        if (!abort.signal.aborted) send({ id: m.id, result: { content: [{ type: 'text', text: r.text }], isError: r.failed } })
      })
    } else send({ id: m.id, error: { code: -32601, message: 'method not found' } })
  }
  for (const a of open.values()) a.abort()
}
