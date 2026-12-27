import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import http from 'node:http'
import { networkInterfaces } from 'node:os'

/** The network this machine is on. It is known by its router, because names and address ranges are the same in many places. */
export interface Net {
  address: string
  device: string
  router: string
  name: string
}
const out = (cmd: string, ...args: string[]) =>
  new Promise<string>((ok) => execFile(cmd, args, { timeout: 4000 }, (e, text) => ok(e ? '' : text)))
const json = (t: string): any[] => {
  try {
    return JSON.parse(t)
  } catch {
    return []
  }
}
const HOME_RANGE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/

/** Only a real adapter with a private address counts: never a tunnel, a container bridge or a public address. */
export async function currentNetwork(): Promise<Net | null> {
  for (const r of json(await out('ip', '-j', '-4', 'route', 'show', 'default'))) {
    if (!r.gateway || !/^[\w.-]+$/.test(r.dev) || !existsSync(`/sys/class/net/${r.dev}/device`)) continue
    const address = networkInterfaces()[r.dev]?.find((a) => a.family === 'IPv4' && !a.internal && HOME_RANGE.test(a.address))?.address
    const router = json(await out('ip', '-j', 'neigh', 'show', r.gateway, 'dev', r.dev)).find((n) => n.lladdr)?.lladdr
    if (!address || !router) continue
    const name = (await out('nmcli', '-t', '-e', 'no', '-f', 'DEVICE,NAME', 'connection', 'show', '--active'))
      .split('\n')
      .find((l) => l.startsWith(`${r.dev}:`))
      ?.slice(r.dev.length + 1)
    return { address, device: r.dev, router, name: name || r.dev }
  }
  return null
}

/** The command that would let phones in, when a firewall is known to keep them out. The owner decides; it is never run here. */
export async function firewall(net: Net, port: number): Promise<string | null> {
  const zone = (await out('firewall-cmd', `--get-zone-of-interface=${net.device}`)).trim()
  if (!/^[\w-]+$/.test(zone)) return null
  const open = await out('sh', '-c', 'firewall-cmd "--zone=$0" "--query-port=$1/tcp" 2>/dev/null || true', zone, String(port))
  return open.trim() === 'no' ? `sudo firewall-cmd --zone=${zone} --add-port=${port}/tcp` : null
}

/** Whether the product answers somebody who calls it by its address on the network. Some refuse on purpose. */
export function welcomes(socketPath: string, host: string): Promise<boolean> {
  return new Promise((ok) => {
    const r = http.get({ socketPath, path: '/', headers: { host }, timeout: 4000 }, (a) => {
      a.resume()
      ok(![400, 403, 421].includes(a.statusCode ?? 0))
    })
    r.on('error', () => ok(false))
    r.on('timeout', () => {
      r.destroy()
      ok(false)
    })
  })
}
