import http from 'node:http'
import net from 'node:net'
import { lookup } from 'node:dns/promises'
import { rmSync } from 'node:fs'

/** Package registries only. Hosts that accept uploads of arbitrary data to others stay out. */
export const REGISTRIES = [
  'registry.npmjs.org',
  'pypi.org',
  'files.pythonhosted.org',
  'index.crates.io',
  'static.crates.io',
  'proxy.golang.org',
  'sum.golang.org',
]
/** Mapped addresses (::ffff:a.b.c.d) are judged by the IPv4 rules; a rule for the mapped range itself would match every IPv4 address. */
export const privateAddress = (ip: string) => {
  const l = new net.BlockList()
  for (const [a, n] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.168.0.0', 16],
  ] as const)
    l.addSubnet(a, n)
  l.addSubnet('::', 127, 'ipv6')
  l.addSubnet('fc00::', 7, 'ipv6')
  l.addSubnet('fe80::', 10, 'ipv6')
  return l.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4')
}

/**
 * HTTPS-only forward proxy on a unix socket. CONNECT to an allowlisted host on port 443 and
 * nothing else. TLS stays end to end; the proxy sees host names, not content.
 */
export async function startEgress(socket: string, allow: string[], onDecision?: (host: string, allowed: boolean) => void) {
  rmSync(socket, { force: true })
  const srv = http.createServer((_, res) => {
    res.writeHead(403).end('Only HTTPS to approved hosts is available.\n')
  })
  srv.on('connect', async (req, client: net.Socket) => {
    client.on('error', () => {})
    const [host = '', port] = (req.url ?? '').split(':')
    const deny = (why: string) => {
      onDecision?.(host, false)
      client.end(`HTTP/1.1 403 Forbidden\r\n\r\n${why}\n`)
    }
    if (port !== '443' || !allow.includes(host.toLowerCase())) return deny('host is not on the allowlist')
    try {
      const { address } = await lookup(host)
      if (privateAddress(address)) return deny('private address')
      const up = net.connect(443, address, () => {
        client.write('HTTP/1.1 200 OK\r\n\r\n')
        up.pipe(client)
        client.pipe(up)
      })
      up.on('error', () => client.destroy())
      client.on('close', () => up.destroy())
      onDecision?.(host, true)
    } catch {
      client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    }
  })
  await new Promise<void>((ok, no) => {
    srv.on('error', no)
    srv.listen(socket, ok)
  })
  return {
    close: () => {
      srv.closeAllConnections()
      srv.close()
      rmSync(socket, { force: true })
    },
  }
}
