import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { REGISTRIES, startEgress } from './egress.ts'

const INNER = join(import.meta.dirname, 'inner.mjs'),
  JAIL = join(import.meta.dirname, 'jail.mjs')
const ROOT = join(import.meta.dirname, '../..')
const NODE_HOME = dirname(dirname(realpathSync(process.execPath)))
const BROWSER_HOME = '/opt/brave.com'
export const BROWSER = '/opt/brave.com/brave/brave'
/** Sockets have a 107-byte path limit, so they live in the short per-user runtime directory. */
export const SOCKETS = join(process.env.XDG_RUNTIME_DIR ?? '/tmp', 'software-factory')
/** The owner's time zone, for what the owner uses. Builds and checks run in UTC, so that they do not depend on the machine. */
export const LOCAL = { TZ: Intl.DateTimeFormat().resolvedOptions().timeZone }
export interface SandboxOptions {
  /** Directory mounted at /work. */
  workspace: string
  /** 'write' changes the real files; 'scratch' writes to memory and discards; 'read' refuses writes. */
  mode: 'write' | 'scratch' | 'read'
  /** Read-only mounts: sandbox path -> host path. */
  mounts?: Record<string, string>
  /** Persistent data directory mounted at /data. */
  data?: string
  /** Writable directory mounted at /out, for screenshots. */
  out?: string
  /** Package cache. One per project: a shared cache would let one project poison another. */
  cache?: string
  /** The cache can be read, and what is written to it is thrown away. */
  cacheScratch?: boolean
  env?: Record<string, string>
  registries?: boolean
  /** Adds the headless browser and test libraries. */
  browser?: boolean
  /** Host unix socket that forwards to $PORT inside. */
  expose?: string
  /** With `expose`: runs the command itself rather than a jailed product, for the owner's own terminal. */
  open?: boolean
  /** With `expose`: a proxy socket beside it leads to the hosts the owner allowed. */
  outside?: boolean
  memoryMb?: number
  tasks?: number
}
export interface ExecResult {
  code: number
  output: string
  timedOut: boolean
  ms: number
}

/** bubblewrap arguments. Everything not listed here does not exist inside. */
export function sandboxArgs(o: SandboxOptions, command: string[], egress?: string): string[] {
  const ro = (from: string, to = from) => ['--ro-bind-try', from, to]
  const a = [
    '--unshare-all',
    '--die-with-parent',
    '--new-session',
    '--cap-drop',
    'ALL',
    '--hostname',
    'factory',
    ...ro('/usr'),
    '--symlink',
    'usr/bin',
    '/bin',
    '--symlink',
    'usr/bin',
    '/sbin',
    '--symlink',
    'usr/lib',
    '/lib',
    '--symlink',
    'usr/lib64',
    '/lib64',
    ...['/etc/fonts', '/etc/ssl', '/etc/pki', '/etc/alternatives', '/etc/ld.so.cache', '/etc/crypto-policies', '/etc/mime.types'].flatMap(
      (p) => ro(p),
    ),
    // Its own names for itself, and nothing of the host's: many servers and their tests listen on localhost by name.
    ...['hosts', 'nsswitch.conf', ...(process.getuid?.() === 1000 ? ['passwd', 'group'] : [])].flatMap((f) =>
      ro(join(import.meta.dirname, 'etc', f), `/etc/${f}`),
    ),
    ...ro(NODE_HOME, '/opt/node'),
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--perms',
    '1777',
    '--tmpfs',
    '/tmp',
    '--dir',
    '/home/dev',
    '--dir',
    '/run',
    ...ro(INNER, '/opt/factory/inner.mjs'),
    ...ro(JAIL, '/opt/factory/jail.mjs'),
    '--dir',
    '/data',
    '--dir',
    '/scratch',
  ]
  if (o.mode === 'write') a.push('--bind', o.workspace, '/work')
  else if (o.mode === 'read') a.push('--ro-bind', o.workspace, '/work')
  else a.push('--overlay-src', o.workspace, '--tmp-overlay', '/work')
  // Git metadata is never writable from inside: hooks and config there would run on the host.
  // A worktree's .git is a file and a clone's is a directory; both are hidden or read-only.
  if (o.mode === 'write' && existsSync(join(o.workspace, '.git'))) a.push('--ro-bind', join(o.workspace, '.git'), '/work/.git')
  if (o.data) a.push('--bind', o.data, '/data')
  if (o.out) a.push('--bind', o.out, '/out')
  if (o.cache)
    a.push(...(o.cacheScratch ? ['--overlay-src', o.cache, '--tmp-overlay', '/home/dev/.cache'] : ['--bind', o.cache, '/home/dev/.cache']))
  if (o.browser)
    a.push(
      ...ro(BROWSER_HOME),
      ...ro(join(ROOT, 'node_modules/playwright-core'), '/opt/factory/node_modules/playwright-core'),
      ...ro(join(ROOT, 'node_modules/axe-core'), '/opt/factory/node_modules/axe-core'),
    )
  for (const [to, from] of Object.entries(o.mounts ?? {})) a.push('--ro-bind', from, to)
  if (egress) a.push('--bind', egress, '/run/egress.sock')
  if (o.expose) a.push('--bind', dirname(o.expose), '/run/expose')
  const env: Record<string, string> = {
    HOME: '/home/dev',
    PATH: '/work/node_modules/.bin:/opt/node/bin:/usr/bin',
    LANG: 'C.UTF-8',
    TERM: 'dumb',
    CI: '1',
    NO_COLOR: '1',
    npm_config_cache: '/home/dev/.cache/npm',
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    // A repository can name the exact pnpm it wants. Without a network pnpm spends minutes trying to fetch that one before every command, so the one that is here does the work.
    // Before a script it would also install again whatever looks out of date: it clears node_modules first and then waits for the network.
    pnpm_config_pm_on_fail: 'ignore',
    pnpm_config_verify_deps_before_run: 'false',
    PIP_CACHE_DIR: '/home/dev/.cache/pip',
    CARGO_HOME: '/home/dev/.cache/cargo',
    ...(o.data ? { DATA_DIR: '/data' } : {}),
    ...(egress
      ? {
          FACTORY_EGRESS: '/run/egress.sock',
          HTTPS_PROXY: 'http://127.0.0.1:3128',
          https_proxy: 'http://127.0.0.1:3128',
          npm_config_https_proxy: 'http://127.0.0.1:3128',
        }
      : { npm_config_offline: 'true' }),
    ...(o.expose ? { FACTORY_EXPOSE: `/run/expose/${o.expose.split('/').pop()}` } : {}),
    ...(o.open ? { FACTORY_OPEN: '1' } : {}),
    ...(o.outside
      ? {
          FACTORY_EGRESS: '/run/expose/net.sock',
          HTTPS_PROXY: 'http://127.0.0.1:3128',
          https_proxy: 'http://127.0.0.1:3128',
          NODE_USE_ENV_PROXY: '1',
        }
      : {}),
    ...o.env,
  }
  a.push(
    '--clearenv',
    ...Object.entries(env).flatMap(([k, v]) => ['--setenv', k, v]),
    '--chdir',
    '/work',
    '--',
    '/opt/node/bin/node',
    '/opt/factory/inner.mjs',
    ...command,
  )
  return a
}
export const limits = (o: Pick<SandboxOptions, 'memoryMb' | 'tasks'>) => [
  '-p',
  `MemoryMax=${o.memoryMb ?? 2048}M`,
  '-p',
  'MemorySwapMax=512M',
  '-p',
  `TasksMax=${o.tasks ?? 512}`,
  '-p',
  'CPUWeight=50',
]

const LOOK = 1000,
  /** Less than this part of a processor is what a program needs to wait. In microseconds for each millisecond. */ WORKING = 20
/** What everything in the scope of a process has used of the processor so far, in microseconds. */
function processorTime(pid: number): number | null {
  try {
    const at = /^0::(.+)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, 'utf8'))![1]!
    // Until it has moved into a scope of its own, this would be the count of the factory itself.
    if (!/factory-x-[\w-]+\.scope$/.test(at)) return null
    return Number(/^usage_usec (\d+)/m.exec(readFileSync(`/sys/fs/cgroup${at}/cpu.stat`, 'utf8'))![1])
  } catch {
    return null
  }
}

/** Runs one command to completion. Output is capped, keeping the start and the end. */
export async function exec(
  o: SandboxOptions,
  command: string[],
  x: {
    timeoutMs?: number
    signal?: AbortSignal
    onOutput?: (s: string) => void
    /** Ends a command that has said nothing and used no processor for so long: it waits for what will not come. */ idleMs?: number
  } = {},
): Promise<ExecResult> {
  mkdirSync(SOCKETS, { recursive: true, mode: 0o700 })
  if (o.cache) mkdirSync(o.cache, { recursive: true })
  if (o.data) mkdirSync(o.data, { recursive: true })
  const sock = join(SOCKETS, `e-${randomUUID().slice(0, 12)}.sock`)
  const denied = new Set<string>()
  const egress = o.registries
    ? await startEgress(sock, REGISTRIES, (h, ok) => {
        if (!ok) denied.add(h)
      })
    : undefined
  const unit = `factory-x-${randomUUID().slice(0, 12)}`
  const started = Date.now()
  try {
    return await new Promise((resolve, reject) => {
      // systemd-run would otherwise replace every ${NAME} and $$ in the command before the shell sees it.
      const child = spawn(
        'systemd-run',
        [
          '--user',
          '--scope',
          '--quiet',
          '--collect',
          '--expand-environment=no',
          `--unit=${unit}`,
          ...limits(o),
          'bwrap',
          ...sandboxArgs(o, command, egress && sock),
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            PATH: '/usr/bin',
            XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
            DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
          },
        },
      )
      let head = '',
        tail = '',
        timedOut = false,
        hung = false,
        moved = Date.now(),
        used = 0
      const take = (b: Buffer) => {
        const t = b.toString()
        moved = Date.now()
        x.onOutput?.(t)
        if (head.length < 12000) head += t
        else tail = (tail + t).slice(-24000)
      }
      child.stdout.on('data', take)
      child.stderr.on('data', take)
      // Killing the scope takes every descendant with it, whatever they did to their process groups.
      const kill = () => spawn('systemctl', ['--user', 'kill', '--signal=KILL', `${unit}.scope`], { stdio: 'ignore' })
      const timer = setTimeout(() => {
        timedOut = true
        kill()
      }, x.timeoutMs ?? 120000)
      const watch = x.idleMs
        ? setInterval(() => {
            const now = child.pid ? processorTime(child.pid) : null
            // Without a count nobody can say that it does nothing.
            if (now === null || now - used > WORKING * LOOK) {
              used = now ?? used
              moved = Date.now()
            } else if (Date.now() - moved >= x.idleMs!) {
              hung = true
              kill()
            }
            used = now ?? used
          }, LOOK)
        : undefined
      x.signal?.addEventListener('abort', kill, { once: true })
      if (x.signal?.aborted) kill()
      child.on('error', reject)
      child.on('close', (code) => {
        clearTimeout(timer)
        clearInterval(watch)
        x.signal?.removeEventListener('abort', kill)
        if (x.signal?.aborted) return reject(x.signal.reason)
        let output = tail ? `${head}\n[... output trimmed ...]\n${tail}` : head
        if (timedOut) output += `\n[stopped after ${x.timeoutMs ?? 120000} ms]`
        else if (hung)
          output += `\n[stopped: for ${Math.round(x.idleMs! / 1000)} seconds it printed nothing and did nothing, so it was waiting for something that does not come. If one of your cases never ends, that is its result: give every case a time limit of its own and print it as "did not end".]`
        if (denied.size) output += `\n[network: blocked ${[...denied].join(', ')}]`
        resolve({ code: timedOut || hung ? 124 : (code ?? 137), output, timedOut: timedOut || hung, ms: Date.now() - started })
      })
    })
  } finally {
    egress?.close()
    rmSync(sock, { force: true })
  }
}
export const sh = (o: SandboxOptions, script: string, x?: Parameters<typeof exec>[2]) => exec(o, ['/usr/bin/bash', '-c', script], x)
