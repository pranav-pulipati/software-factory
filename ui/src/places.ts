import type { ProjectCard, ProjectView } from '../../src/kernel/types.ts'
import { VIEWS } from './router.ts'
import type { ViewName } from './router.ts'
import { designed } from './views/AtWork.tsx'

/** The pages of a product, in words. */
export const LABEL: Record<ViewName, string> = {
  product: 'Product',
  live: 'Activity',
  promises: 'Requirements',
  changes: 'Changes',
  design: 'Design',
  plan: 'Plan',
  code: 'Code',
  operate: 'Operate',
}
/** Its sign. */
export const VIEW_SIGN = {
  product: 'product',
  live: 'map',
  promises: 'met',
  changes: 'change',
  design: 'design',
  plan: 'plan',
  code: 'code',
  operate: 'pulse',
} as const
/** A page is listed only when there is something on it. */
export const shownIn = (card: ProjectCard | undefined, view: ProjectView | null): ViewName[] =>
  VIEWS.filter((v) =>
    v === 'design' ? (view ? designed(view) : !!card?.design) : v !== 'changes' || (view ? view.changes.length > 0 : !!card?.changed),
  )
