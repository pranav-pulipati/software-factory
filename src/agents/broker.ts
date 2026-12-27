import http from 'node:http'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Tool } from './provider.ts'
import { validate } from './schema.ts'

/**
 * Lends tools to agent processes over MCP (streamable HTTP, JSON responses). Each session gets its
 * own random token; closing the session revokes it. The server listens on loopback only.
 */
export class Broker {
  #grants = new Map<string, { tools: Tool[]; signal: AbortSignal }>()
  #server: http.Server | undefined
  #port = 0

  async listen() {
    this.#server = http.createServer((q, s) =>
      this.#handle(q, s).catch(() => {
        if (!s.headersSent) s.writeHead(500)
        s.end()
      }),
    )
    await new Promise<void>((ok) => this.#server!.listen(0, '127.0.0.1', ok))
    this.#port = (this.#server.address() as AddressInfo).port
  }
  close() {
    this.#server?.closeAllConnections()
    this.#server?.close()
  }

  grant(tools: Tool[], signal: AbortSignal) {
    const token = randomBytes(24).toString('base64url')
    this.#grants.set(token, { tools, signal })
    return {
      config: {
        mcpServers: { factory: { type: 'http', url: `http://127.0.0.1:${this.#port}/mcp`, headers: { Authorization: `Bearer ${token}` } } },
      },
      revoke: () => {
        this.#grants.delete(token)
      },
    }
  }

  async #handle(q: http.IncomingMessage, s: http.ServerResponse) {
    const grant = this.#grants.get((q.headers.authorization ?? '').replace(/^Bearer /, ''))
    if (!grant) {
      s.writeHead(401).end()
      return
    }
    if (q.method !== 'POST') {
      s.writeHead(405).end()
      return
    }
    let body = ''
    for await (const c of q) {
      body += c
      if (body.length > 4e6) {
        s.writeHead(413).end()
        return
      }
    }
    const m = JSON.parse(body)
    if (m.id === undefined) {
      s.writeHead(202).end()
      return
    }
    const send = (x: object) =>
      s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...x }))
    if (m.method === 'initialize')
      return send({
        result: {
          protocolVersion: m.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'factory', version: '0.1.0' },
        },
      })
    if (m.method === 'ping') return send({ result: {} })
    if (m.method === 'tools/list')
      return send({ result: { tools: grant.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) } })
    if (m.method === 'tools/call') {
      const tool = grant.tools.find((t) => t.name === m.params.name)
      if (!tool) return send({ error: { code: -32602, message: 'unknown tool' } })
      const r = await callTool(tool, m.params.arguments ?? {}, grant.signal)
      const content: object[] = [{ type: 'text', text: r.text }]
      for (const x of [...(r.imagePng ? [r.imagePng] : []), ...(r.images ?? [])])
        content.push({ type: 'image', data: x.toString('base64'), mimeType: x[0] === 0xff ? 'image/jpeg' : 'image/png' })
      return send({ result: { content, isError: r.failed } })
    }
    send({ error: { code: -32601, message: 'method not found' } })
  }
}
export async function callTool(
  tool: Tool,
  args: unknown,
  signal: AbortSignal,
): Promise<{ text: string; imagePng?: Buffer; images?: Buffer[]; failed: boolean }> {
  const bad = tool.foreign ? [] : validate(tool.input, args)
  if (bad.length) return { text: `Invalid arguments: ${bad.join('; ')}`, failed: true }
  try {
    return { ...(await tool.run(args, signal)), failed: false }
  } catch (e: any) {
    return { text: `Tool failed: ${e?.message ?? e}`, failed: true }
  }
}
