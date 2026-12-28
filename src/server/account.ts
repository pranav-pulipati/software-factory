import { join } from 'node:path'
import type { Account, Limits } from '../kernel/types.ts'
import type { Vault } from '../ops/vault.ts'
import type { Workforce } from '../factory/workforce.ts'
import type { Deps as Views } from './views.ts'

type Deps = Views & { workforce: Workforce; home: string }

export const keysFile = (home: string) => join(home, 'keys.json')
export const modelKey = (vault: Vault, home: string): string | undefined => vault.read(keysFile(home))['anthropic']

/** Asks the maker of the models whether the key is one of theirs. Nothing but the key is sent, and it costs nothing. */
async function tried(key: string) {
  if (!/^[\x21-\x7e]{20,300}$/.test(key)) throw new Error('That does not look like an API key')
  const r = await fetch(`${process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'}/v1/models?limit=1`, {
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new Error('There is no connection, so the key could not be tried. It was not saved')
  })
  if (r.status === 401 || r.status === 403) throw new Error('Anthropic does not accept this key')
  if (!r.ok) throw new Error(`Anthropic answered ${r.status}, so the key could not be tried. It was not saved`)
}

/** How the models are paid for, and what was used. A key is never shown again but for its last four characters. */
export function account(d: Deps, vault: Vault): Account {
  const own = modelKey(vault, d.home),
    key = own ?? process.env.ANTHROPIC_API_KEY,
    now = new Date(),
    since = (t: Date) => Number(d.store.get('SELECT coalesce(sum(cost),0) c FROM sessions WHERE started>=?', t.getTime())!.c)
  return {
    pays: key ? 'key' : 'plan',
    ends: key ? key.slice(-4) : null,
    from: own ? 'here' : key ? 'environment' : null,
    sealed: vault.sealed,
    today: since(new Date(now.getFullYear(), now.getMonth(), now.getDate())),
    month: since(new Date(now.getFullYear(), now.getMonth(), 1)),
    limits: d.workforce.limits(),
    awake: d.store.setting('awake', false),
  }
}
export async function setKey(d: Deps, vault: Vault, key: string): Promise<Account> {
  if (key) await tried(key)
  const all = vault.read(keysFile(d.home))
  if (key) all['anthropic'] = key
  else delete all['anthropic']
  vault.write(keysFile(d.home), all)
  // What waited for the old way of paying goes on at once.
  d.workforce.forgetCapacity()
  d.engine.wake()
  return account(d, vault)
}
/** What waited because of a limit goes on at once, if the new one allows it. */
export function setLimits(d: Deps, vault: Vault, b: Record<string, unknown>): Account {
  const read = (k: keyof Limits) => {
    const v = b[k]
    if (v === null || v === undefined) return null
    if (typeof v !== 'number' || !(v > 0) || v > 100_000) throw new Error('A limit is an amount in dollars, above zero')
    return Math.round(v * 100) / 100
  }
  d.store.setSetting('limits', { day: read('day'), work: read('work') } satisfies Limits)
  d.engine.wake()
  return account(d, vault)
}
