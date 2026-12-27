import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import http from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Rehearsal, Runtime } from '../kernel/types.ts'
import { clear } from '../sandbox/confine.ts'
import { limits, LOCAL, sandboxArgs, SOCKETS } from '../sandbox/sandbox.ts'
import { copy, Front, sys } from './operations.ts'

const LASTS = 30 * 60_000,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
interface Running extends Rehearsal {
  front: Front
  timer: NodeJS.Timeout
}
/**
 * Lets the owner use a version that waits for their yes, beside the one that is live. It runs on a copy of the product's
 * data, in the same sandbox, without the product's secrets and without any network, because nobody has agreed to it yet.
 * It ends by itself, also when the factory is gone, and nothing it did is kept.
 */
export class Trials {
  #home: string
  #own: string
  #running = new Map<string, Running>()
  #starting = new Set<string>()
  constructor(home: string) {
    this.#home = home
    this.#own =
      home === join(homedir(), '.local/share/software-factory') ? '' : `${createHash('sha256').update(home).digest('hex').slice(0, 6)}-`
  }
  unit(p: string) {
    return `factory-trial-${this.#own}${p}.service`
  }
  #dir(p: string, x: string) {
    return join(this.#home, 'projects', p, x)
  }
  #socket(p: string) {
    return join(SOCKETS, `trial-${this.#own}${p}`, 'app.sock')
  }
  of(p: string): Rehearsal | null {
    const t = this.#running.get(p)
    return t ? { commit: t.commit, url: t.url, until: t.until } : null
  }
  async start(p: string, build: { commit: string; dir: string; runtime: Runtime }): Promise<Rehearsal> {
    const now = this.of(p)
    if (now?.commit === build.commit) return now
    if (this.#starting.has(p)) throw new Error('It is starting already')
    this.#starting.add(p)
    try {
      await this.stop(p)
      const data = this.#dir(p, 'trial'),
        live = this.#dir(p, 'data'),
        socket = this.#socket(p),
        unit = this.unit(p)
      if (existsSync(live)) await copy(live, data)
      else mkdirSync(data, { recursive: true })
      mkdirSync(join(socket, '..'), { recursive: true, mode: 0o700 })
      rmSync(socket, { force: true })
      const args = sandboxArgs(
        {
          workspace: build.dir,
          mode: 'read',
          data,
          expose: socket,
          env: { ...LOCAL, PORT: '8080', HOST: '127.0.0.1', NODE_ENV: 'production' },
        },
        [`exec ${build.runtime.start}`],
      )
      await sys('systemctl', ['--user', 'reset-failed', unit]).catch(() => {})
      await sys('systemd-run', [
        '--user',
        '--quiet',
        '--collect',
        '--expand-environment=no',
        `--unit=${unit}`,
        `--description=Factory trial of ${p}`,
        ...limits({ memoryMb: 1024 }),
        '-p',
        'TimeoutStopSec=5',
        '-p',
        `RuntimeMaxSec=${LASTS / 1000}`,
        '/usr/bin/env',
        '--ignore-signal=TERM',
        '/usr/bin/bwrap',
        ...args,
      ])
      if (!(await this.#ready(p, build.runtime.health))) {
        const log = await sys('journalctl', ['--user', '-u', unit, '-n', '20', '--no-pager', '-o', 'cat']).catch(() => '')
        await this.stop(p)
        throw new Error(`It did not start on a copy of your data. Its last output:\n${log.slice(-1200)}`)
      }
      const front = await this.#front(socket),
        until = Date.now() + LASTS,
        timer = setTimeout(() => void this.stop(p), LASTS)
      timer.unref()
      this.#running.set(p, { commit: build.commit, url: `http://127.0.0.1:${front.port}`, until, front, timer })
      return this.of(p)!
    } catch (e) {
      await this.stop(p)
      throw e
    } finally {
      this.#starting.delete(p)
    }
  }
  async #front(socket: string) {
    for (let port = 4951; port < 5000; port++) {
      const f = new Front(port, socket, 3000)
      try {
        await f.listen()
        return f
      } catch {
        /* taken */
      }
    }
    throw new Error('No free port between 4951 and 4999')
  }
  async #ready(p: string, path: string) {
    const ask = () =>
      new Promise<boolean>((ok) => {
        const r = http.get({ socketPath: this.#socket(p), path, timeout: 2000 }, (s) => {
          s.resume()
          ok((s.statusCode ?? 500) < 300)
        })
        r.on('error', () => ok(false))
        r.on('timeout', () => {
          r.destroy()
          ok(false)
        })
      })
    for (let i = 0; i < 100; i++) {
      if (await ask()) return true
      if (
        i > 4 &&
        i % 5 === 4 &&
        /^(failed|inactive)/.test(await sys('systemctl', ['--user', 'show', '-P', 'ActiveState', this.unit(p)]).catch(() => 'inactive'))
      )
        return false
      await sleep(200)
    }
    return false
  }
  /** Ends it and throws away what it did. Also clears what an earlier factory may have left. */
  async stop(p: string) {
    const t = this.#running.get(p)
    if (t) {
      clearTimeout(t.timer)
      t.front.close()
      this.#running.delete(p)
    }
    await sys('systemctl', ['--user', 'stop', this.unit(p)]).catch(() => {})
    clear(this.#dir(p, 'trial'))
  }
  async close() {
    await Promise.all([...this.#running.keys()].map((p) => this.stop(p)))
  }
}
