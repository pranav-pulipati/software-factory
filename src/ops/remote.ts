import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeInside } from '../sandbox/confine.ts'

export interface Target {
  host: string
  port: number
}
export interface Shipment {
  project: string
  version: number
  health: string
  recipe: string
  secrets: Record<string, string>
  /** Puts the source of the released commit into an empty folder. */ source: (dir: string) => Promise<unknown>
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export function checkTarget(t: { host?: unknown; port?: unknown }): Target {
  const host = String(t.host ?? '').trim(),
    port = Number(t.port)
  if (!/^[A-Za-z0-9_][\w.-]*(@[A-Za-z0-9][\w.-]*)?$/.test(host))
    throw new Error('Give the server as you would to ssh, such as me@server.example.com or a name from your ssh config')
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a port from 1024 to 65535')
  return { host, port }
}

/** Runs one command on the owner's server with the owner's own ssh, keys and known hosts. It never answers a question or accepts an unknown host. */
export function ssh(
  host: string,
  args: string[],
  o: { input?: string; from?: NodeJS.ReadableStream; timeoutMs?: number; signal?: AbortSignal; options?: string[] } = {},
): Promise<{ code: number; out: string; err: string }> {
  return new Promise((ok, no) => {
    const c = spawn(
      'ssh',
      ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', ...(o.options ?? []), '--', host, ...args],
      { stdio: ['pipe', 'pipe', 'pipe'], signal: o.signal, timeout: o.timeoutMs ?? 60000 },
    )
    let out = '',
      err = ''
    c.stdout.on('data', (x) => {
      if (out.length < 1e6) out += x
    })
    c.stderr.on('data', (x) => {
      err = (err + x).slice(-20000)
    })
    c.stdin.on('error', () => {})
    c.on('error', no)
    c.on('close', (code) => ok({ code: code ?? 1, out, err }))
    if (o.from) o.from.pipe(c.stdin)
    else c.stdin.end(o.input ?? '')
  })
}

/**
 * Puts a released version on the owner's server as a container and keeps the version before it until the
 * new one answers. If it does not, the old version returns with the data it had. The product listens on the
 * server's loopback address only: putting it on the internet is the owner's own step.
 */
export async function deployTo(
  t: Target,
  s: Shipment,
  signal: AbortSignal | undefined,
  options: string[] = [],
): Promise<{ engine: string; note: string }> {
  const name = `factory-${s.project}`,
    image = `factory/${s.project}`,
    tag = `${image}:v${s.version}`
  const sh = async (what: string, script: string, o: Parameters<typeof ssh>[2] = {}) => {
    const r = await ssh(t.host, [`sh -c ${q(script)}`], { signal, options, ...o })
    if (r.code) throw new Error(`${what} on ${t.host} failed.\n${(r.err || r.out).trim().slice(-3000) || `Exit code ${r.code}`}`)
    return r.out.trim()
  }
  const long = Object.entries(s.secrets).find(([, v]) => /[\r\n]/.test(v))
  if (long) throw new Error(`The secret ${long[0]} has more than one line, which a container cannot be given`)
  const engine = await sh(
    'Looking for podman or docker',
    'for t in podman docker; do command -v $t >/dev/null 2>&1 && $t info >/dev/null 2>&1 && { echo $t; exit 0; }; done; echo "Neither podman nor docker can be used by this account" >&2; exit 7',
  )
  if (engine !== 'podman' && engine !== 'docker') throw new Error(`The server answered something unexpected: ${engine.slice(0, 200)}`)

  const dir = mkdtempSync(join(tmpdir(), 'factory-ship-'))
  try {
    await s.source(dir)
    writeInside(dir, '.factory.containerfile', s.recipe)
    const tar = spawn('/usr/bin/tar', ['-C', dir, '-cf', '-', '.'], { stdio: ['ignore', 'pipe', 'ignore'] })
    await sh(
      'Building the image',
      `set -e; d=$(mktemp -d); trap 'rm -rf "$d"' EXIT; tar -xf - -C "$d"; ${engine} build -q -t ${tag} -f "$d/.factory.containerfile" "$d"`,
      { from: tar.stdout, timeoutMs: 20 * 60000 },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const env = Object.keys(s.secrets).length > 0
  await sh(
    'Storing the secrets',
    `umask 077; mkdir -p ~/.config/factory && ${env ? `cat > ~/.config/factory/${s.project}.env` : `rm -f ~/.config/factory/${s.project}.env`}`,
    {
      input: Object.entries(s.secrets)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(''),
    },
  )

  const E = engine,
    has = (n: string) => `${E} container inspect ${n} >/dev/null 2>&1`,
    inImage = (extra: string, script: string) =>
      `${E} run --rm -i --network none --user 0 --entrypoint /bin/sh ${extra} ${tag} -c ${q(script)}`
  const back = `${E} rm -f ${name} >/dev/null 2>&1; if ${has(`${name}-old`)}; then ${E} rename ${name}-old ${name} && ${E} start ${name} >/dev/null; fi`
  await sh(
    'Starting the new version',
    `
if ${has(name)}; then ${E} rm -f ${name}-old >/dev/null 2>&1; elif ${has(`${name}-old`)}; then ${E} rename ${name}-old ${name}; fi
mkdir -p ~/.local/share/factory; b=~/.local/share/factory/${s.project}.tar; umask 077
if ${has(name)}; then
  ${E} stop -t 10 ${name} >/dev/null && ${E} rename ${name} ${name}-old || exit 8
  ${inImage(`-v ${name}:/data:ro`, 'tar -C /data -cf - .')} > "$b.new" && mv "$b.new" "$b" || { ${back}; echo "The data could not be copied first" >&2; exit 9; }
fi
${E} run -d --name ${name} --network host --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --memory 1g --pids-limit 512 -v ${name}:/data -e PORT=${t.port} -e HOST=127.0.0.1 -e NODE_ENV=production ${env ? `--env-file ~/.config/factory/${s.project}.env ` : ''}${tag} >/dev/null || { ${back}; exit 10; }`,
    { timeoutMs: 180000 },
  )

  const answers = async () => {
    const r = await ssh(t.host, [], {
      signal,
      options: [...options, '-W', `127.0.0.1:${t.port}`],
      input: `GET ${s.health || '/'} HTTP/1.0\r\nHost: 127.0.0.1:${t.port}\r\nConnection: close\r\n\r\n`,
      timeoutMs: 8000,
    }).catch(() => null)
    // Something else on that port could answer too, so the container itself has to be up and never have been restarted.
    return (
      !!r &&
      /^HTTP\/1\.[01] 2\d\d/.test(r.out) &&
      (await sh('Looking at the container', `${E} inspect -f '{{.State.Running}} {{.RestartCount}}' ${name}`)) === 'true 0'
    )
  }
  const ready = async (tries: number) => {
    for (let i = 0; i < tries; i++) {
      if (await answers()) return true
      await sleep(1500)
    }
    return false
  }
  if (!(await ready(20))) {
    const log = await sh('Reading the log', `${E} logs --tail 40 ${name} 2>&1`).catch(() => '')
    const old = await sh(
      'Going back',
      `b=~/.local/share/factory/${s.project}.tar; ${E} rm -f ${name} >/dev/null 2>&1
if ${has(`${name}-old`)}; then ${inImage(`-v ${name}:/data`, 'find /data -mindepth 1 -delete; tar -C /data -xf -')} < "$b" && ${E} rename ${name}-old ${name} && ${E} start ${name} >/dev/null && echo back; fi`,
      { timeoutMs: 120000 },
    )
    throw new Error(
      `Version ${s.version} did not answer on ${t.host}. ${old === 'back' ? ((await ready(10)) ? 'The version before it runs again with the data it had.' : 'The version before it was started again with the data it had, but does not answer yet. Look at the server.') : 'There was no earlier version to go back to.'}\n${log.slice(-3000)}`,
    )
  }
  await sh(
    'Tidying up',
    `${E} rm -f ${name}-old >/dev/null 2>&1; ${E} images --format '{{.Tag}}' ${image} | sort -t v -k 2 -n -r | tail -n +3 | while read -r v; do ${E} rmi ${image}:"$v" >/dev/null 2>&1; done; true`,
  )
  const stays =
    engine === 'docker' ||
    (await sh(
      'Looking at the account',
      'test -e "/var/lib/systemd/linger/$(id -un)" && systemctl --user is-enabled podman-restart 2>/dev/null || true',
    )) === 'enabled'
  return {
    engine,
    note: stays
      ? ''
      : 'It will not start by itself after the server restarts. On the server, run: loginctl enable-linger, then systemctl --user enable podman-restart',
  }
}
