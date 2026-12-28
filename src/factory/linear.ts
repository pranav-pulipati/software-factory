import { join } from 'node:path'
import type { LinearLink, LinearState } from '../kernel/types.ts'
import type { Abroad } from './github.ts'
import { Part } from './place.ts'

/** A question to Linear, with the owner's own key. It asks and is never called. */
export async function linear<T>(key: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(process.env.LINEAR_API_URL ?? 'https://api.linear.app/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: key },
    body: JSON.stringify({ query, variables }),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw new Error('Linear cannot be reached')
  })
  if (r.status === 401 || r.status === 403) throw new Error('Linear does not accept this key')
  // Linear answers 200 or 400 to a question that went wrong, and says why in the body.
  const x = (await r.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null
  if (x?.errors?.length) {
    const m = String(x.errors[0]!.message)
    throw new Error(/authenticat/i.test(m) ? 'Linear does not accept this key' : `Linear: ${m.slice(0, 200)}`)
  }
  if (!r.ok || !x?.data) throw new Error(`Linear answered ${r.status}`)
  return x.data
}
interface Ticket {
  id: string
  identifier: string
  title: string
  description: string | null
  url: string
  creator: { name: string } | null
}
const OPEN = `query($label:String!){issues(first:30,filter:{labels:{name:{eqIgnoreCase:$label}},state:{type:{nin:["completed","canceled"]}}}){nodes{id identifier title description url creator{name}}}}`
const SAY = `mutation($id:String!,$body:String!){commentCreate(input:{issueId:$id,body:$body}){success}}`

/**
 * Issues from Linear that carry the product's label become work, and hear what came of it. Only members of the owner's
 * workspace can write there, so unlike on GitHub nobody has to be asked whether they may.
 */
export class Linear extends Part {
  /** Starts a change. The factory gives this, because the parts do not know it. */
  begin: (p: string, request: string, about: Partial<Abroad>) => unknown = () => {
    throw new Error('not connected')
  }
  #seen = new Map<string, { problem: string | null; at: number }>()
  #key() {
    return this.ops.vault.read(join(this.home, 'keys.json'))['linear']
  }
  link(p: string): LinearLink | null {
    return this.store.project(p)?.settings.linear ?? null
  }
  state(p: string): LinearState {
    return { possible: !!this.#key(), link: this.link(p), problem: null, at: null, ...this.#seen.get(p) }
  }
  connect(p: string, want: Partial<LinearLink> | null): LinearState {
    const project = this.store.project(p)!,
      save = (linear: LinearLink | undefined) => this.store.updateProject(p, { settings: { ...project.settings, linear } })
    this.#seen.delete(p)
    if (want === null) {
      save(undefined)
      return this.state(p)
    }
    if (!this.#key()) throw new Error('Give your Linear key under Account first')
    const now = this.link(p),
      label = typeof want.label === 'string' && want.label.trim() ? want.label.trim().slice(0, 50) : (now?.label ?? 'ptah')
    // One issue would be built twice.
    const other = this.store
      .projects()
      .find((x) => x.id !== p && !x.archived && x.settings.linear?.label.toLowerCase() === label.toLowerCase())
    if (other) throw new Error(`${other.name} takes the label "${label}" already. Choose another one for this product`)
    save({ label, answer: typeof want.answer === 'boolean' ? want.answer : (now?.answer ?? false) })
    return this.state(p)
  }
  /** One look at every connected product. A failure is shown there and tried again; it never stops the others. */
  async look() {
    const key = this.#key()
    if (!key) return
    for (const { id: p, archived, paused } of this.store.projects()) {
      const link = this.link(p)
      if (!link || archived || paused || !this.blueprint(p)) continue
      let problem: string | null = null
      try {
        await this.#takeIn(p, key, link)
        if (link.answer) await this.#tell(p, key)
      } catch (e: any) {
        problem = String(e.message).slice(0, 400)
      }
      if (problem && this.#seen.get(p)?.problem !== problem) this.store.emit(p, 'linear.trouble', { error: problem })
      this.#seen.set(p, { problem, at: Date.now() })
    }
  }
  async #takeIn(p: string, key: string, link: LinearLink) {
    const known = new Set(this.store.nodes<Abroad>(p, 'change').flatMap((c) => c.data.ticket?.id ?? [])),
      { issues } = await linear<{ issues: { nodes: Ticket[] } }>(key, OPEN, { label: link.label })
    for (const i of issues.nodes.reverse()) {
      if (known.has(i.id) || !i.title?.trim()) continue
      const title = i.title.trim().slice(0, 300)
      this.begin(p, `${title}\n\n${(i.description ?? '').trim().slice(0, 20_000)}`.trim(), {
        ticket: { id: i.id, name: i.identifier, title, url: i.url, by: i.creator?.name ?? 'somebody' },
      })
    }
  }
  /** Said once, when it is over. Work that is taken up again after it stopped is told of when it ends the second time. */
  async #tell(p: string, key: string) {
    const failed = new Set(
      this.engine
        .runs(p)
        .filter((r) => r.workflow === 'change' && r.status === 'failed')
        .map((r) => r.input['change']),
    )
    for (const c of this.store.nodes<Abroad>(p, 'change')) {
      const { ticket } = c.data,
        end = failed.has(c.id) && !['released', 'delivered', 'declined'].includes(c.status) ? 'failed' : c.status
      if (!ticket || ticket.said === end) continue
      const text =
        c.status === 'released'
          ? `This is built, tried and released in ${this.store.project(p)!.name}.`
          : c.status === 'delivered'
            ? `This is built and tried. It waits for review${c.data.pullRequest ? `: ${c.data.pullRequest}` : ` on the branch ${c.data.branch ?? ''}`.trimEnd()}.`
            : c.status === 'declined'
              ? 'The owner decided against this change.'
              : end === 'failed'
                ? 'Ptah could not finish this. The owner of this product has been told why.'
                : null
      if (!text) continue
      await linear(key, SAY, { id: ticket.id, body: text })
      this.store.setStatus(p, c.id, this.store.node(p, c.id)!.status, { ticket: { ...ticket, said: end } })
    }
  }
}
