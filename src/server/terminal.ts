import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { REGISTRIES, startEgress } from '../sandbox/egress.ts'
import { limits, LOCAL, sandboxArgs, SOCKETS } from '../sandbox/sandbox.ts'
import { Front } from '../ops/operations.ts'

const PTY = join(import.meta.dirname, '../sandbox/pty.py')
const n = (x: number, d: number) => Math.min(500, Math.max(2, Math.floor(Number(x) || d)))
interface Term {
  project: string
  child: ChildProcess
  unit: string
  buffer: Buffer[]
  size: number
  clients: Set<ServerResponse>
  done: boolean
}
/**
 * Interactive shells inside a project's sandbox. The pseudo-terminal is created inside, too. Package
 * registries are reachable, and a server started on $PORT answers on a loopback port of this machine.
 */
export class Terminals {
  #all = new Map<string, Term>()
  async open(project: string, workspace: string, cache: string, cols: number, rows: number, onExit: () => void) {
    if ([...this.#all.values()].filter((t) => !t.done).length >= 8) throw new Error('Too many terminals are open')
    mkdirSync(cache, { recursive: true })
    const id = randomUUID(),
      unit = `factory-t-${id.slice(0, 12)}`,
      socks = join(SOCKETS, `t-${id.slice(0, 12)}`)
    mkdirSync(socks, { recursive: true, mode: 0o700 })
    const net = await startEgress(join(socks, 'net.sock'), REGISTRIES)
    let front: Front | undefined,
      port = 0
    for (let p = 4950; p < 4999 && !front; p++) {
      const f = new Front(p, join(socks, 'app.sock'), 0)
      try {
        await f.listen()
        front = f
        port = p
      } catch {
        /* taken */
      }
    }
    const args = sandboxArgs(
      {
        workspace,
        mode: 'write',
        cache,
        expose: join(socks, 'app.sock'),
        open: true,
        outside: true,
        mounts: { '/opt/factory/pty.py': PTY },
        env: {
          ...LOCAL,
          PS1: '\\w $ ',
          TERM: 'xterm-256color',
          npm_config_https_proxy: 'http://127.0.0.1:3128',
          npm_config_offline: 'false',
          DATA_DIR: '/tmp',
          PORT: '8080',
        },
      },
      ['/usr/bin/python3', '-I', '/opt/factory/pty.py', String(n(cols, 100)), String(n(rows, 30))],
    )
    const child = spawn('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, ...limits({}), 'bwrap', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: '/usr/bin',
        XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
        DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      },
    })
    const t: Term = { project, child, unit, buffer: [], size: 0, clients: new Set(), done: false }
    const take = (b: Buffer) => {
      t.buffer.push(b)
      t.size += b.length
      while (t.size > 200000 && t.buffer.length > 1) t.size -= t.buffer.shift()!.length
      for (const c of t.clients) c.write(b)
    }
    child.stdout!.on('data', take)
    child.stderr!.on('data', take)
    child.stdin!.on('error', () => {})
    child.on('error', (e) => take(Buffer.from(String(e))))
    child.on('close', () => {
      t.done = true
      net.close()
      front?.close()
      rmSync(socks, { recursive: true, force: true })
      for (const c of t.clients) c.end()
      setTimeout(() => this.#all.delete(id), 60000).unref()
      onExit()
    })
    this.#all.set(id, t)
    return { id, url: port ? `http://127.0.0.1:${port}` : null }
  }
  attach(id: string, res: ServerResponse) {
    const t = this.#all.get(id)
    if (!t) return false
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
    res.flushHeaders()
    for (const b of t.buffer) res.write(b)
    if (t.done) res.end()
    else {
      t.clients.add(res)
      res.on('close', () => t.clients.delete(res))
    }
    return true
  }
  input(id: string, data: string) {
    const t = this.#all.get(id)
    if (!t || t.done) return false
    t.child.stdin!.write(JSON.stringify({ i: data }) + '\n')
    return true
  }
  resize(id: string, cols: number, rows: number) {
    const t = this.#all.get(id)
    if (!t || t.done) return false
    t.child.stdin!.write(JSON.stringify({ r: [n(cols, 100), n(rows, 30)] }) + '\n')
    return true
  }
  close(id: string) {
    const t = this.#all.get(id)
    if (t && !t.done) spawn('systemctl', ['--user', 'kill', '--signal=KILL', `${t.unit}.scope`], { stdio: 'ignore' })
  }
  closeAll() {
    for (const id of this.#all.keys()) this.close(id)
  }
}
