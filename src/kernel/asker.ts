import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Whose request is being answered. The record says "owner" for everything a person does; where somebody else than the
 * owner did it, it says who. `over`: work that the request started goes on long after it, and is not theirs.
 */
export interface Asker {
  id: string
  /** Null for the owner. */ name: string | null
  over: boolean
}
export const asking = new AsyncLocalStorage<Asker>()
/** The person behind what happens now, when it is not the owner. */
export const somebody = (): { who: string; whoId: string } | null => {
  const a = asking.getStore()
  return a && a.name !== null && !a.over ? { who: a.name, whoId: a.id } : null
}
