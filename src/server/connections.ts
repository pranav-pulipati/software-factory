import type { Connections } from '../kernel/types.ts'
import type { Vault } from '../ops/vault.ts'
import { linear } from '../factory/linear.ts'
import { keysFile } from './account.ts'
import type { Send } from './notify.ts'

type Deps = { home: string }

/** What a place understands. What it is not known to understand gets plain JSON, so that anything can be connected. */
const kind = (at: URL): { name: string; body: (title: string, text: string) => [type: string, body: string] } => {
  const json = (x: object): [string, string] => ['application/json', JSON.stringify(x)]
  if (at.hostname === 'hooks.slack.com') return { name: 'Slack', body: (t, x) => json({ text: `*${t}*\n${x}`.trim() }) }
  if (/^(\w+\.)?discord(app)?\.com$/.test(at.hostname))
    return { name: 'Discord', body: (t, x) => json({ content: `**${t}**\n${x}`.trim().slice(0, 1900), allowed_mentions: { parse: [] } }) }
  if (/^ntfy\./.test(at.hostname)) return { name: 'ntfy', body: (t, x) => ['text/plain; charset=utf-8', `${t}\n${x}`.trim()] }
  return { name: at.hostname, body: (title, text) => json({ title, text }) }
}
function address(s: string): URL {
  const at = URL.canParse(s) ? new URL(s) : null
  if (!at || (at.protocol !== 'https:' && !(at.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(at.hostname))))
    throw new Error('That is not an address that begins with https://')
  return at
}
async function post(at: URL, title: string, text: string) {
  const [type, body] = kind(at).body(title, text)
  const r = await fetch(at, {
    method: 'POST',
    headers: { 'content-type': type },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new Error(`${kind(at).name} cannot be reached`)
  })
  if (!r.ok) throw new Error(`${kind(at).name} answered ${r.status}, so messages would not arrive`)
}

/** An address or a key is as good as a password there, so neither is ever shown again. */
export function connections(d: Deps, vault: Vault): Connections {
  const { linear: key, messages } = vault.read(keysFile(d.home))
  return { linear: key ? key.slice(-4) : null, messages: messages ? kind(new URL(messages)).name : null }
}
function save(d: Deps, vault: Vault, name: 'linear' | 'messages', value: string) {
  const all = vault.read(keysFile(d.home))
  if (value) all[name] = value
  else delete all[name]
  vault.write(keysFile(d.home), all)
  return connections(d, vault)
}
/** Both are tried before they are kept. */
export async function connect(d: Deps, vault: Vault, b: Record<string, unknown>): Promise<Connections> {
  if (typeof b['linear'] === 'string') {
    const key = b['linear'].trim()
    if (key) {
      if (!/^[\x21-\x7e]{20,300}$/.test(key)) throw new Error('That does not look like a key from Linear')
      await linear(key, '{viewer{id}}')
    }
    save(d, vault, 'linear', key)
  }
  if (typeof b['messages'] === 'string') {
    const at = b['messages'].trim()
    if (at) await post(address(at), 'Ptah is connected', 'It writes here when something waits for you, and when something is released.')
    save(d, vault, 'messages', at)
  }
  return connections(d, vault)
}
/** The same that the desktop shows, sent to the owner's address. What cannot be delivered is in the inbox all the same. */
export const messenger =
  (d: Deps, vault: Vault): Send =>
  (title, body) => {
    const at = vault.read(keysFile(d.home))['messages']
    if (at) void post(new URL(at), title, body).catch(() => {})
  }
