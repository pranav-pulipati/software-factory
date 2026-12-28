import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Ask, May, PersonView } from '../kernel/types.ts'
import type { Store } from '../kernel/store.ts'

interface Person {
  id: string
  name: string
  may: Exclude<May, 'own'>
  /** The key itself is told once and never kept. */ hash: string
  since: number
}
export interface Me {
  id: string
  /** Null for the owner. */ name: string | null
  may: May
}
export const OWNER: Me = { id: 'owner', name: null, may: 'own' }
const hash = (key: string) => createHash('sha256').update(key).digest('hex'),
  MAYS = ['look', 'ask', 'decide'] as const

/** What each right adds to the one before it. Whatever is on neither list belongs to the owner, a new route as well. */
const HIDDEN = /^\/api\/(account|connections|people|ready|terminals)(\/|$)|^\/api\/projects\/[^/]+\/open-editor$/,
  P = '^/api/projects/[^/]+',
  ASK = [
    `POST ${P}/changes$`,
    `POST ${P}/changes/[^/]+/(talk|prove)$`,
    `POST ${P}/sessions/[^/]+/message$`,
    `POST ${P}/design/ask$`,
    `POST ${P}/(verify|strength|trace)$`,
  ],
  DECIDE = [
    `POST ${P}/(settle|answers|approve|release|trial|request|try)$`,
    `DELETE ${P}/trial$`,
    `PUT ${P}/assign$`,
    `POST ${P}/changes/[^/]+/take-back$`,
    `POST ${P}/releases/[^/]+/rollback$`,
    `POST ${P}/design/(edit|try|restore)$`,
    `POST ^/api/runs/[^/]+/(cancel|retry)$`,
  ]
const fits = (list: string[], method: string, path: string) =>
  list.some((x) => x.startsWith(`${method} `) && new RegExp(x.slice(method.length + 1)).test(path))
export function allowed(may: May, method: string, path: string): boolean {
  if (may === 'own') return true
  if (HIDDEN.test(path)) return false
  if (method === 'GET') return true
  return ((may === 'ask' || may === 'decide') && fits(ASK, method, path)) || (may === 'decide' && fits(DECIDE, method, path))
}
export const refusal = (may: May) =>
  may === 'look'
    ? 'You may look at everything here. Ask the owner if you should be able to change something'
    : 'This is for the owner to do'

/** People besides the owner. Without any, everything is as it always was. */
export class People {
  readonly #store: Store
  /** Who has which product open, by open connection. */
  #here = new Map<object, { me: Me; project: string | null; end: () => void }>()
  #told = new Set<() => void>()
  constructor(store: Store) {
    this.#store = store
  }
  #all() {
    return this.#store.setting<Person[]>('people', [])
  }
  /** Whose key it is. Every key is compared, so that the time it takes says nothing. */
  whose(key: string): Me | null {
    const given = Buffer.from(hash(key))
    let found: Person | null = null
    for (const p of this.#all()) if (timingSafeEqual(Buffer.from(p.hash), given)) found = p
    return found && { id: found.id, name: found.name, may: found.may }
  }
  list(): PersonView[] {
    return this.#all().map(({ id, name, may, since }) => ({ id, name, may, since }))
  }
  #right(may: unknown) {
    const m = MAYS.find((x) => x === may)
    if (!m) throw new Error('Say what they may do: look, ask or decide')
    return m
  }
  invite(name: unknown, may: unknown): { people: PersonView[]; key: string } {
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    if (!n) throw new Error('Say who it is')
    if (this.#all().some((x) => x.name.toLowerCase() === n.toLowerCase())) throw new Error(`There is a ${n} already`)
    const key = randomBytes(32).toString('base64url'),
      p: Person = { id: randomBytes(6).toString('hex'), name: n, may: this.#right(may), hash: hash(key), since: Date.now() }
    this.#store.setSetting('people', [...this.#all(), p])
    this.#tell()
    return { people: this.list(), key }
  }
  change(id: string, may: unknown): PersonView[] {
    const m = this.#right(may)
    this.#store.setSetting(
      'people',
      this.#all().map((x) => (x.id === id ? { ...x, may: m } : x)),
    )
    this.#part(id)
    return this.list()
  }
  remove(id: string): PersonView[] {
    this.#store.setSetting(
      'people',
      this.#all().filter((x) => x.id !== id),
    )
    this.#part(id)
    return this.list()
  }
  /** What is open ends at once, and comes back with the rights they have now, or not at all. */
  #part(id: string) {
    for (const [k, x] of this.#here)
      if (x.me.id === id) {
        this.#here.delete(k)
        x.end()
      }
    this.#tell()
  }
  /** Somebody opened a page and stays there until the connection ends. `news`: called when others come and go. */
  arrive(me: Me, project: string | null, end: () => void, news: () => void): () => void {
    const k = {}
    this.#here.set(k, { me, project, end })
    this.#told.add(news)
    if (this.#all().length) this.#tell()
    return () => {
      this.#told.delete(news)
      this.#here.delete(k)
      if (this.#all().length) this.#tell()
    }
  }
  #tell() {
    for (const f of this.#told) f()
  }
  /** Everybody else who is here now, once for each product. */
  others(me: Me) {
    const out = new Map<string, { id: string; name: string | null; project: string | null }>()
    for (const { me: x, project } of this.#here.values())
      if (x.id !== me.id) out.set(`${x.id} ${project}`, { id: x.id, name: x.name, project })
    return [...out.values()]
  }
  /** Says whose decision it is. Everybody who may decide still can: it is a word among people, not a lock. */
  assign(asks: Ask[], project: string, id: string, to: string | null) {
    const open = new Set(asks.map((a) => `${a.project} ${a.id}`)),
      key = `${project} ${id}`
    if (!open.has(key)) throw new Error('That was settled already')
    if (to !== null && to !== 'owner' && this.#all().find((x) => x.id === to)?.may !== 'decide')
      throw new Error('Only somebody who may decide can be given a decision')
    const now = Object.fromEntries(Object.entries(this.#store.setting<Record<string, string>>('assigned', {})).filter(([k]) => open.has(k)))
    if (to === null) delete now[key]
    else now[key] = to
    this.#store.setSetting('assigned', now)
    this.#tell()
  }
  /** With whom each decision lies. */
  given(asks: Ask[]): Ask[] {
    const to = this.#store.setting<Record<string, string>>('assigned', {}),
      by = new Map(this.#all().map((x) => [x.id, x.name]))
    return asks.map((a) => {
      const id = to[`${a.project} ${a.id}`]
      return id && (id === 'owner' || by.has(id)) ? { ...a, with: { id, name: by.get(id) ?? null } } : a
    })
  }
}
