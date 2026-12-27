import type { TaskData } from '../kernel/types.ts'
import type { Store } from '../kernel/store.ts'
import type { Tool } from '../agents/provider.ts'
import { obj, str } from '../agents/schema.ts'
import { BRIEF, words } from './fitting.ts'

/**
 * So long the writer of the promises waits for the engineer; then it goes on from the request alone. Long, because an
 * engineer who read for 219 seconds before settling met promises that somebody else had guessed. A hand-in ends it at once.
 */
const PATIENCE = 480_000
/**
 * Who says what a request of few words means. Most of such a change is decided and not asked for, and whoever decides has
 * to know the code, the pages and the people. So its engineer settles it before writing, and independent QA makes promises
 * and checks from that. Where the owner spelled the behaviour out there is nothing to settle, and both begin at once.
 */
export class Intent {
  #store: Store
  #waiting = new Map<string, (said: string) => void>()
  constructor(store: Store) {
    this.#store = store
  }
  /** What the engineer settled; empty where nothing was left open, or nothing was said. */
  settled(p: string, t: TaskData, signal: AbortSignal): Promise<string> {
    const had = this.#store.node<TaskData>(p, t.id)?.data.settled
    if (had !== undefined || !Intent.isOpen(t)) return Promise.resolve(had ?? '')
    return new Promise((ok) => {
      const done = (said: string) => {
          clearTimeout(late)
          signal.removeEventListener('abort', stop)
          this.#waiting.delete(`${p} ${t.id}`)
          ok(said)
        },
        stop = () => done(''),
        late = setTimeout(() => this.over(p, t.id), PATIENCE)
      signal.addEventListener('abort', stop)
      this.#waiting.set(`${p} ${t.id}`, done)
      if (signal.aborted) stop()
    })
  }
  static isOpen(t: TaskData) {
    return t.direct === true && !t.whole && words(t.instructions) < BRIEF
  }
  /** Nothing more is coming: the work is handed in, its engineer has ended, or it took too long. Kept with the task, since whoever waits may only begin to after this. */
  over(p: string, id: string) {
    const t = this.#store.node<TaskData>(p, id)
    if (t && Intent.isOpen(t.data) && t.data.settled === undefined) this.#store.setStatus(p, id, t.status, { settled: '' })
    this.#waiting.get(`${p} ${id}`)?.('')
  }
  tool(p: string, id: string): Tool {
    return {
      name: 'settle',
      description:
        'Before you write code: say what this short request means for the people who will use it. Independent people make promises and hidden checks from it, and do not see your work.',
      input: obj({
        meaning: str(
          'What they can do afterwards, from beginning to end, and the rules and limits that they will notice. How it is used from outside where you know it already: routes, fields, labels, messages. Short plain lines, at most a page. Leave out how it is built.',
        ),
      }),
      run: async ({ meaning }) => {
        const t = this.#store.node<TaskData>(p, id)!
        if (t.data.settled !== undefined)
          return {
            text: t.data.settled
              ? 'It is settled already. Build it.'
              : 'The promises are being made from the request alone by now. Build it.',
          }
        this.#store.setStatus(p, id, t.status, { settled: meaning }, 'builder')
        this.#waiting.get(`${p} ${id}`)?.(meaning)
        return { text: 'Settled. The promises are being written from it now and reach you as a message. Build it.' }
      },
    }
  }
}
