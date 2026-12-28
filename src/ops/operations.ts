import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { startEgress } from '../sandbox/egress.ts'
import { clear, unlock } from '../sandbox/confine.ts'
import http from 'node:http'
import net from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Store } from '../kernel/store.ts'
import { answers, type GraphNode, type Nearby, type ReleaseData, type Runtime } from '../kernel/types.ts'
import { currentNetwork, firewall, welcomes, type Net } from './nearby.ts'
import { Viewer } from './view.ts'
import { Vault } from './vault.ts'
import { limits, LOCAL, sandboxArgs, sh, SOCKETS } from '../sandbox/sandbox.ts'

export const sys = (cmd: string, args: string[]) =>
  new Promise<string>((ok, no) =>
    execFile(cmd, args, { maxBuffer: 16e6 }, (e, out, err) => (e ? no(new Error((err || e.message).trim())) : ok(out))),
  )
/** Copies links as links and refuses nothing a product may have left behind, such as sockets. Instant on btrfs. */
export const copy = async (from: string, to: string) => {
  mkdirSync(join(to, '..'), { recursive: true })
  await sys('cp', ['-a', '--reflink=auto', '-T', from, to])
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export interface Deployment {
  project: string
  version: number
  commit: string
  dir: string
  runtime: Runtime
  run: string | null
}

/** Accepts connections on a stable loopback port and holds them while a release is being swapped. The owner can open it to their own network as well. */
export class Front {
  #server: net.Server
  #near: net.Server | undefined
  #guests = new Set<net.Socket>()
  port: number
  address = ''
  constructor(port: number, socket: string, patience = 15000) {
    this.port = port
    this.#take = (c) => {
      c.on('error', () => {})
      c.pause()
      const until = Date.now() + patience
      const dial = () => {
        const up = net.connect(socket)
        up.once('connect', () => {
          c.pipe(up)
          up.pipe(c)
          c.resume()
        })
        up.on('error', () => {
          if (!c.destroyed && Date.now() < until) setTimeout(dial, 150)
          else c.destroy()
        })
        c.once('close', () => up.destroy())
      }
      dial()
    }
    this.#server = net.createServer(this.#take)
  }
  #take: (c: net.Socket) => void
  listen() {
    return new Promise<void>((ok, no) => {
      this.#server.once('error', no)
      this.#server.listen(this.port, '127.0.0.1', ok)
    })
  }
  /** One exact address, never every address of the machine. An empty one closes it, and shows out whoever is still in. */
  async open(address: string) {
    if (address === this.address) return
    this.#near?.close()
    this.#near = undefined
    this.address = ''
    for (const c of this.#guests) c.destroy()
    this.#guests.clear()
    if (!address) return
    const s = net.createServer((c) => {
      this.#guests.add(c)
      c.once('close', () => this.#guests.delete(c))
      this.#take(c)
    })
    await new Promise<void>((ok, no) => {
      s.once('error', no)
      s.listen(this.port, address, ok)
    })
    this.#near = s
    this.address = address
  }
  close() {
    this.#server.close()
    void this.open('')
  }
}

/** The service manager writes "Stopping" only when it was told to stop a product, never when the product ends or crashes by itself. */
export const stoppedOutside = (log: string): boolean =>
  / systemd\[\d+\]: (Started|Stopping) /.exec(
    log
      .split('\n')
      .filter((l) => /^\S+ \S+ systemd\[\d+\]: (Started|Stopping) /.test(l))
      .at(-1) ?? '',
  )?.[1] === 'Stopping'

/**
 * Runs released products as systemd user units, in the same sandbox they were verified in: read-only
 * code, one writable data directory, and no network beyond the hosts the owner allowed. Units outlive the factory process.
 */
export class Operations {
  #store: Store
  #home: string
  #fronts = new Map<string, Front>()
  #timer: NodeJS.Timeout | undefined
  #failing = new Map<string, number>()
  #busy = new Set<string>()
  onIncident: (project: string, incident: string, detail: string) => void = () => {}
  /** Names that no other copy of the data uses, so that a copy never takes over what the original runs. */
  #own: string
  constructor(store: Store, home: string) {
    this.#store = store
    this.#home = home
    this.#own =
      home === join(homedir(), '.local/share/software-factory') ? '' : `${createHash('sha256').update(home).digest('hex').slice(0, 6)}-`
  }

  #dir(p: string, ...r: string[]) {
    return join(this.#home, 'projects', p, ...r)
  }
  unit(p: string, v: number) {
    return `factory-app-${this.#own}${p}-v${v}.service`
  }
  #socket(p: string) {
    return join(SOCKETS, `${this.#own}${p}`, 'app.sock')
  }
  live(p: string): GraphNode<ReleaseData> | undefined {
    return this.#store.nodes<ReleaseData>(p, 'release').find((r) => r.status === 'live')
  }
  url(p: string) {
    const f = this.#fronts.get(p)
    return f && this.live(p)?.data.url ? `http://127.0.0.1:${f.port}` : null
  }

  #viewers = new Map<string, Promise<Viewer>>()
  /** Where the control centre shows the live product, opened when it is first looked at. */
  async viewer(p: string, frames: string[]): Promise<string | null> {
    if (!this.url(p)) return null
    let v = this.#viewers.get(p)
    if (!v) {
      const x = new Viewer(this.#socket(p), frames)
      v = x.listen(4900, 4950).then(() => x)
      this.#viewers.set(p, v)
      v.catch(() => this.#viewers.delete(p))
    }
    return `http://127.0.0.1:${(await v).port}`
  }
  #closeViewer(p: string) {
    void this.#viewers.get(p)?.then(
      (v) => v.close(),
      () => {},
    )
    this.#viewers.delete(p)
  }

  // ---- what the owner lets a product reach
  #proxies = new Map<string, { close(): void }>()
  #hosts(p: string) {
    return this.#store.project(p)?.settings.hosts ?? []
  }
  vault = new Vault()
  #secretsFile(p: string) {
    return this.#dir(p, 'secrets.json')
  }
  #secrets(p: string): Record<string, string> {
    return this.vault.read(this.#secretsFile(p))
  }
  /** The values, for putting the product on the owner's server. Never sent to a page or an agent. */
  secretsFor(p: string): Record<string, string> {
    return this.#secrets(p)
  }
  secretNames(p: string) {
    return Object.keys(this.#secrets(p)).sort()
  }
  /** Values are written once and never read back out; an empty value removes the secret. */
  async setSecret(p: string, name: string, value: string) {
    if (
      !/^[A-Z][A-Z0-9_]{1,60}$/.test(name) ||
      /^(PATH|HOME|HOST|PORT|DATA_DIR|LANG|TERM|SHELL|HTTPS?_PROXY|NO_PROXY|LD_.*|NODE_.*|PYTHON.*|BASH_.*|ENV|IFS|FACTORY_.*)$/.test(name)
    )
      throw new Error('Use a name in capitals, such as STRIPE_KEY, that the system does not already use')
    this.#idle(p)
    const all = this.#secrets(p)
    if (value) all[name] = value
    else delete all[name]
    this.vault.write(this.#secretsFile(p), all)
    this.#store.emit(p, value ? 'secret.set' : 'secret.removed', { name }, 'owner')
    await this.restart(p)
  }
  async setHosts(p: string, hosts: string[]) {
    const clean = [...new Set(hosts.map((h) => h.trim().toLowerCase()).filter(Boolean))]
    const bad = clean.find((h) => !/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(h))
    if (bad) throw new Error(`"${bad}" is not a host name such as api.example.com`)
    this.#idle(p)
    const project = this.#store.project(p)!
    this.#store.updateProject(p, { settings: { ...project.settings, hosts: clean } })
    await this.restart(p)
  }
  async #openProxy(p: string) {
    this.#proxies.get(p)?.close()
    this.#proxies.delete(p)
    const hosts = this.#hosts(p)
    if (!hosts.length) return
    const refused = new Set<string>(),
      sock = join(this.#socket(p), '..', 'net.sock')
    mkdirSync(join(sock, '..'), { recursive: true, mode: 0o700 })
    this.#proxies.set(
      p,
      await startEgress(sock, hosts, (h, ok) => {
        if (!ok && !refused.has(h) && refused.size < 20) {
          refused.add(h)
          this.#store.emit(p, 'network.refused', { host: h.slice(0, 200) }, 'operations')
        }
      }),
    )
  }
  /** How to run a released command-line product from any folder: its own files are named in full. */
  command(p: string): string | null {
    const { dir, runtime } = this.live(p)?.data ?? {}
    if (!dir || runtime?.surface !== 'cli') return null
    return runtime.start
      .split(' ')
      .map((w) => (/^[\w.@/-]+$/.test(w) && !w.startsWith('/') && existsSync(join(dir, w)) ? join(dir, w) : w))
      .join(' ')
  }
  /** Runs it once in the sandbox, for the owner to try. Nothing it writes is kept. */
  async tryOut(p: string, args: string, input: string) {
    const { dir, runtime } = this.live(p)?.data ?? {}
    if (!dir || runtime?.surface !== 'cli') throw new Error('No command-line version is released')
    const tmp = mkdtempSync(join(tmpdir(), 'factory-try-')),
      file = join(tmp, 'input')
    writeFileSync(file, input)
    try {
      const { code, output, ms } = await sh(
        { workspace: dir, mode: 'scratch', mounts: { '/opt/factory/input': file }, env: { ...LOCAL, DATA_DIR: '/tmp/data' } },
        `mkdir -p /tmp/data; { ${runtime.start} ${args}\n} < /opt/factory/input`,
        { timeoutMs: 30000 },
      )
      return { code, output, ms }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  /** One request to the running product, for the owner to see what it answers. */
  ask(
    p: string,
    q: { method: string; path: string; headers: Record<string, string>; body: string },
  ): Promise<{ status: number; type: string; body: string; ms: number }> {
    const url = this.url(p)
    if (!url) throw new Error('The product is not running')
    const began = Date.now(),
      headers = { 'content-type': 'application/json', ...q.headers, host: new URL(url).host, 'content-length': Buffer.byteLength(q.body) }
    return new Promise((ok, no) => {
      const r = http.request({ socketPath: this.#socket(p), method: q.method, path: q.path, headers, timeout: 15000 }, (a) => {
        let body = '',
          done = false
        a.setEncoding('utf8')
        const end = () => {
          if (!done) {
            done = true
            ok({ status: a.statusCode ?? 0, type: String(a.headers['content-type'] ?? ''), body, ms: Date.now() - began })
          }
        }
        a.on('data', (x) => {
          body += x
          if (body.length > 200_000) {
            body = body.slice(0, 200_000) + '\n(the rest is not shown)'
            end()
            r.destroy()
          }
        })
        a.on('end', end)
        a.on('error', (e) => {
          if (!done) no(e)
        })
      })
      r.on('timeout', () => r.destroy(new Error('The product did not answer within 15 seconds')))
      r.on('error', no)
      r.end(q.body)
    })
  }
  /** Opens a product to the network the owner is on now, and to no other: elsewhere it closes by itself. */
  async setNearby(p: string, on: boolean) {
    const project = this.#store.project(p)!,
      net = on ? await currentNetwork() : null
    if (on && !this.url(p)) throw new Error('The product is not running')
    if (on && !net) throw new Error('This computer is not on a home or office network')
    this.#store.updateProject(p, { settings: { ...project.settings, nearby: net ? { router: net.router, name: net.name } : undefined } })
    this.#store.emit(p, net ? 'nearby.opened' : 'nearby.closed', net ? { network: net.name } : {}, 'owner')
    await this.#openNearby(net)
  }
  /** What the owner has to know to get in from a phone. */
  async nearby(p: string): Promise<Nearby> {
    const want = this.#store.project(p)?.settings.nearby,
      front = this.#fronts.get(p)
    if (!want || !front) return { on: false }
    if (!front.address) return { on: true, network: want.name, url: null }
    const net = await currentNetwork(),
      host = `${front.address}:${front.port}`
    return {
      on: true,
      network: want.name,
      url: `http://${host}`,
      refused: !(await welcomes(this.#socket(p), host)),
      firewall: net ? await firewall(net, front.port) : null,
    }
  }
  async #openNearby(known?: Net | null) {
    const wanted = [...this.#fronts].map(([p, front]) => ({ front, net: this.#store.project(p)?.settings.nearby }))
    if (!wanted.some((x) => x.net || x.front.address)) return
    const now = known ?? (await currentNetwork())
    for (const { front, net } of wanted) await front.open(net && now?.router === net.router ? now.address : '').catch(() => {})
  }
  #idle(p: string) {
    if (this.#busy.has(p)) throw new Error('A release is starting. Try again in a moment')
  }
  /** Starts the live release again, so that it sees new secrets and hosts. */
  async restart(p: string) {
    const r = this.live(p)
    if (!r?.data.url) return
    this.#idle(p)
    this.#busy.add(p)
    try {
      const d = this.#asDeployment(p, r)
      await this.#stopUnit(p, d.version)
      await this.#startUnit(d)
      if (!(await this.#ready(p, d.runtime.health, d.version)))
        throw new Error(
          `The new setting is saved, but the product does not start with it. Its last output:\n${(await this.logs(p, 60))
            .split('\n')
            .filter((l) => l && !/ systemd\[\d+\]: /.test(l))
            .map((l) => l.replace(/^\S+ \S+ \S+: /, ''))
            .slice(-15)
            .join('\n')
            .slice(-1200)}`,
        )
    } finally {
      this.#busy.delete(p)
    }
  }

  async #front(p: string) {
    const have = this.#fronts.get(p)
    if (have) return have
    const ports = this.#store.setting<Record<string, number>>('ports', {})
    for (let port = ports[p] ?? 4700; port < 4900; port++) {
      if (ports[p] !== port && Object.values(ports).includes(port)) continue
      const f = new Front(port, this.#socket(p))
      try {
        await f.listen()
      } catch {
        continue
      }
      this.#store.setSetting('ports', { ...ports, [p]: port })
      this.#fronts.set(p, f)
      return f
    }
    throw new Error('No free port between 4700 and 4899')
  }
  async #startUnit(d: Deployment) {
    const unit = this.unit(d.project, d.version),
      data = this.#dir(d.project, 'data'),
      socket = this.#socket(d.project)
    mkdirSync(data, { recursive: true })
    mkdirSync(join(socket, '..'), { recursive: true, mode: 0o700 })
    rmSync(socket, { force: true })
    await this.#openProxy(d.project)
    // What a release may see lies in memory only, in a folder that ends with the owner's session. systemd starts it again from there.
    const values = this.#secrets(d.project),
      secrets = join(socket, '../..', `${basename(join(socket, '..'))}.env.json`)
    rmSync(secrets, { force: true })
    if (Object.keys(values).length) writeFileSync(secrets, JSON.stringify(values), { mode: 0o600 })
    const args = sandboxArgs(
      {
        workspace: d.dir,
        mode: 'read',
        data,
        expose: socket,
        outside: this.#hosts(d.project).length > 0,
        ...(existsSync(secrets) ? { mounts: { '/opt/factory/env.json': secrets } } : {}),
        env: { ...LOCAL, PORT: '8080', HOST: '127.0.0.1', NODE_ENV: 'production' },
      },
      [`exec ${d.runtime.start}`],
    )
    await this.#stopUnit(d.project, d.version) // left over if the factory died during an earlier attempt
    await sys('systemctl', ['--user', 'reset-failed', unit]).catch(() => {})
    await sys('systemd-run', [
      '--user',
      '--quiet',
      '--collect',
      '--expand-environment=no',
      `--unit=${unit}`,
      `--description=Ptah product ${d.project}, version ${d.version}`,
      ...limits({ memoryMb: 1024 }),
      '-p',
      'TimeoutStopSec=10',
      '-p',
      'Restart=on-failure',
      '-p',
      'RestartSec=1',
      '-p',
      'StartLimitBurst=5',
      '-p',
      'StartLimitIntervalSec=60',
      '/usr/bin/env',
      '--ignore-signal=TERM',
      '/usr/bin/bwrap',
      ...args,
    ])
  }
  async #stopUnit(p: string, v: number) {
    await sys('systemctl', ['--user', 'stop', this.unit(p, v)]).catch(() => {})
  }

  probe(p: string, path: string): Promise<boolean> {
    return new Promise((ok) => {
      const r = http.get({ socketPath: this.#socket(p), path, timeout: 3000 }, (s) => {
        s.resume()
        ok((s.statusCode ?? 500) < 300)
      })
      r.on('error', () => ok(false))
      r.on('timeout', () => {
        r.destroy()
        ok(false)
      })
    })
  }
  /** Waits up to 30 seconds, or until systemd has given up restarting the product. */
  async #ready(p: string, path: string, version: number) {
    for (let i = 0; i < 150; i++) {
      if (await this.probe(p, path)) return true
      if (
        i % 5 === 4 &&
        /^(failed|inactive)/.test(
          await sys('systemctl', ['--user', 'show', '-P', 'ActiveState', this.unit(p, version)]).catch(() => 'inactive'),
        )
      )
        return false
      await sleep(200)
    }
    return false
  }

  /**
   * Replaces the running release. The old one stops before the new one starts, because both would
   * write to the same data; visitors' connections wait at the front door meanwhile. If the new
   * release is not healthy, its data changes are discarded and the old release returns.
   */
  async deploy(d: Deployment, status: 'release' | 'rollback' = 'release') {
    const p = d.project,
      id = `release-${d.version}`,
      before = this.live(p),
      s = this.#store
    if (this.#busy.has(p)) throw new Error('Another release of this product is in progress')
    const node = (st: string, url: string | null, notes = '') =>
      s.putNode(
        p,
        {
          id,
          kind: 'release',
          title: `Version ${d.version}`,
          status: st,
          data: { version: d.version, commit: d.commit, url, notes, dir: d.dir, runtime: d.runtime },
        },
        'release',
        d.run,
      )
    if (!answers(d.runtime.surface)) {
      if (before && before.id !== id) s.setStatus(p, before.id, 'previous')
      node('live', null, 'Released as a verified build; nothing keeps running')
      return
    }
    this.#busy.add(p)
    try {
      const data = this.#dir(p, 'data'),
        backup = this.#dir(p, 'backups', `before-v${d.version}-${Date.now()}`)
      const front = await this.#front(p)
      if (before) await this.#stopUnit(p, before.data.version)
      let problem = '',
        saved = false
      try {
        if (existsSync(data)) {
          unlock(data)
          await copy(data, backup)
          saved = true
          this.#pruneBackups(p)
        }
        await this.#startUnit(d)
      } catch (e: any) {
        problem = e.message
      }
      if (!problem && (await this.#ready(p, d.runtime.health, d.version))) {
        s.tx(() => {
          if (before && before.id !== id) s.setStatus(p, before.id, 'previous', {}, 'release', d.run)
          node('live', `http://127.0.0.1:${front.port}`, status === 'rollback' ? 'Restored by rollback' : '')
        })
        this.#failing.delete(p)
        return
      }
      const log = await this.logs(p, 60, d.version)
      await this.#stopUnit(p, d.version)
      node('failed', null, 'Did not become healthy')
      let restored = 'its data was not touched'
      if (saved) {
        // The copy is complete before anything is replaced, and what the failed release left is only removed afterwards.
        const fresh = `${data}.new`,
          old = `${data}.failed`
        try {
          clear(fresh)
          clear(old)
          await copy(backup, fresh)
          renameSync(data, old)
          renameSync(fresh, data)
          restored = 'its data was restored'
        } catch (e: any) {
          restored = `its data could not be restored (${e.message}); the copy is in ${backup}`
        }
        try {
          clear(old)
        } catch {
          /* only wasted space */
        }
      }
      let back = ''
      if (before) {
        const ok = await this.#startUnit(this.#asDeployment(p, before)).then(
          () => this.#ready(p, (before.data as any).runtime.health, before.data.version),
          () => false,
        )
        back = `; version ${before.data.version} ${ok ? 'is running again' : 'did not come back either'}, and ${restored}`
      }
      throw new Error(`Version ${d.version} did not become healthy${back}.\n${problem ? `${problem}\n` : ''}${log}`)
    } finally {
      this.#busy.delete(p)
    }
  }
  #pruneBackups(p: string) {
    const d = this.#dir(p, 'backups')
    for (const f of readdirSync(d)
      .sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1)))
      .slice(5))
      clear(join(d, f))
  }
  #asDeployment(p: string, r: GraphNode<ReleaseData>): Deployment {
    const x = r.data as any
    return { project: p, version: x.version, commit: x.commit, dir: x.dir, runtime: x.runtime, run: null }
  }

  /** Data is kept: only the code goes back. */
  async rollback(p: string, id: string) {
    const r = this.#store.node<ReleaseData>(p, id)
    if (r?.kind !== 'release' || (!['previous', 'stopped'].includes(r.status) && !(r.status === 'live' && !this.url(p))))
      throw new Error('Only a release that is not running can be started again')
    const d = this.#asDeployment(p, r as GraphNode<ReleaseData>)
    if (!existsSync(d.dir)) throw new Error('The build of that release is no longer kept')
    await this.deploy(d, 'rollback')
  }
  async stop(p: string) {
    const r = this.live(p)
    if (!r) throw new Error('Nothing is running')
    await this.#stopUnit(p, r.data.version)
    this.#fronts.get(p)?.close()
    this.#fronts.delete(p)
    this.#closeViewer(p)
    this.#store.setStatus(p, r.id, 'stopped', { url: null }, 'owner')
  }
  async logs(p: string, lines = 300, version?: number) {
    const v = version ?? this.live(p)?.data.version
    if (v === undefined) return ''
    return sys('journalctl', ['--user', '-u', this.unit(p, v), '-n', String(lines), '--no-pager', '-o', 'short-iso']).catch(
      (e) => `Logs are unavailable: ${e.message}`,
    )
  }

  /** After a factory or machine restart: reopen front doors and start any product that should be running. */
  async resume() {
    for (const p of this.#store.projects()) {
      const r = this.live(p.id)
      if (!r?.data.url) continue
      try {
        await this.#front(p.id)
        const d = this.#asDeployment(p.id, r)
        const state = (await sys('systemctl', ['--user', 'is-active', this.unit(p.id, r.data.version)]).catch(() => 'inactive')).trim()
        if (state === 'active') await this.#openProxy(p.id)
        else {
          await this.#startUnit(d)
          this.#store.emit(
            p.id,
            'release.restarted',
            { version: r.data.version, reason: 'It was not running when the factory started' },
            'operations',
          )
        }
      } catch (e: any) {
        this.#store.emit(p.id, 'release.unavailable', { error: e.message }, 'operations')
      }
    }
    await this.#openNearby()
    this.#timer = setInterval(() => void this.watch(), 10000)
    this.#timer.unref()
  }
  close() {
    clearInterval(this.#timer)
    for (const x of this.#proxies.values()) x.close()
    for (const f of this.#fronts.values()) f.close()
    this.#fronts.clear()
    for (const p of [...this.#viewers.keys()]) this.#closeViewer(p)
  }

  /** One round of health checks. Three failures in a row restart the product; if that fails, roll back. */
  async watch() {
    await this.#openNearby()
    for (const p of this.#store.projects()) {
      const r = this.live(p.id)
      if (!r?.data.url || this.#busy.has(p.id)) continue
      const d = this.#asDeployment(p.id, r)
      if (await this.probe(p.id, d.runtime.health)) {
        this.#failing.delete(p.id)
        continue
      }
      const n = (this.#failing.get(p.id) ?? 0) + 1
      this.#failing.set(p.id, n)
      if (n < 3) continue
      this.#busy.add(p.id)
      const log = await this.logs(p.id, 80),
        id = `incident-${this.#store.nodes(p.id, 'incident').length + 1}`
      const outside = stoppedOutside(log)
      let action = 'restarted'
      this.#store.putNode(
        p.id,
        {
          id,
          kind: 'incident',
          title: outside ? `Version ${d.version} was stopped from outside the factory` : `Version ${d.version} stopped answering`,
          status: 'open',
          data: { log, version: d.version, outside },
        },
        'operations',
      )
      try {
        await this.#stopUnit(p.id, d.version)
        await this.#startUnit(d)
        if (!(await this.#ready(p.id, d.runtime.health, d.version))) {
          const back = this.#store
            .nodes<ReleaseData>(p.id, 'release')
            .filter((x) => x.status === 'previous')
            .sort((a, b) => b.data.version - a.data.version)[0]
          if (back) {
            this.#busy.delete(p.id)
            this.#store.setStatus(p.id, r.id, 'failed', {}, 'operations')
            await this.#stopUnit(p.id, d.version)
            this.#store.setStatus(p.id, back.id, 'previous')
            await this.rollback(p.id, back.id)
            action = `rolled back to version ${back.data.version}`
          } else action = 'could not be restored'
        }
      } catch (e: any) {
        action = `could not be restored: ${e.message}`
      } finally {
        this.#busy.delete(p.id)
        this.#failing.delete(p.id)
      }
      this.#store.setStatus(p.id, id, action.startsWith('could not') ? 'open' : 'mitigated', { action }, 'operations')
      // Somebody stopped it, and it runs again: there is no fault in the product to look for.
      if (outside && action === 'restarted') continue
      this.onIncident(
        p.id,
        id,
        `Version ${d.version} stopped answering its health check and was ${action}. Last log lines:\n${log.slice(-4000)}`,
      )
    }
  }
}
