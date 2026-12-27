import http from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import net from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCRIPT = readFileSync(join(import.meta.dirname, 'point.js')),
  PATH = '/__factory/point.js'

/**
 * A second door to a released product, for looking at it inside the control centre. Pages get one script
 * more, which lets the owner point at an element. Everything else passes unchanged. Only the control
 * centre may put these pages in a frame, whatever the product says about frames.
 */
export class Viewer {
  #server: http.Server
  port = 0
  constructor(socket: string, frames: string[]) {
    const hosts = () => [`127.0.0.1:${this.port}`, `localhost:${this.port}`]
    this.#server = http.createServer((q: IncomingMessage, s: ServerResponse) => {
      if (!hosts().includes(q.headers.host ?? '')) {
        s.writeHead(403).end('Refused')
        return
      }
      if (q.url === PATH) {
        s.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(SCRIPT)
        return
      }
      // Compressed or partial pages could not be added to.
      const headers: http.OutgoingHttpHeaders = { ...q.headers }
      delete headers['accept-encoding']
      if (/text\/html/.test(q.headers.accept ?? '')) {
        delete headers.range
        delete headers['if-none-match']
        delete headers['if-modified-since']
      }
      const up = http.request({ socketPath: socket, method: q.method, path: q.url, headers }, (r) => {
        const h = { ...r.headers },
          page = /^text\/html/i.test(h['content-type'] ?? '') && !h['content-encoding'] && q.method === 'GET' && r.statusCode !== 304
        delete h['x-frame-options']
        h['content-security-policy'] = `frame-ancestors ${frames.join(' ')}`
        if (page) {
          delete h['content-length']
          delete h.etag
        }
        s.writeHead(r.statusCode ?? 502, h)
        r.pipe(s, { end: !page })
        if (page) r.on('end', () => s.end(`<script src="${PATH}"></script>`))
        r.on('error', () => s.destroy())
      })
      up.on('error', () => {
        if (s.headersSent) s.destroy()
        else s.writeHead(502, { 'content-type': 'text/plain' }).end('The product does not answer')
      })
      s.on('close', () => up.destroy())
      q.pipe(up)
    })
    this.#server.on('upgrade', (q: IncomingMessage, c: net.Socket, head: Buffer) => {
      c.on('error', () => c.destroy())
      if (!hosts().includes(q.headers.host ?? '')) {
        c.destroy()
        return
      }
      const up = net.connect(socket, () => {
        up.write(`${q.method} ${q.url} HTTP/1.1\r\n`)
        for (let i = 0; i < q.rawHeaders.length; i += 2) up.write(`${q.rawHeaders[i]}: ${q.rawHeaders[i + 1]}\r\n`)
        up.write('\r\n')
        up.write(head)
        up.pipe(c)
        c.pipe(up)
      })
      up.on('error', () => c.destroy())
      c.on('close', () => up.destroy())
    })
  }
  async listen(from: number, to: number) {
    for (let port = from; port < to; port++)
      if (
        await new Promise<boolean>((ok) => {
          this.#server.once('error', () => ok(false))
          this.#server.listen(port, '127.0.0.1', () => {
            this.#server.removeAllListeners('error')
            ok(true)
          })
        })
      ) {
        this.port = port
        return
      }
    throw new Error('No free port to show the product on')
  }
  close() {
    this.#server.close()
    this.#server.closeAllConnections()
  }
}
