import type { Role } from '../../src/kernel/types.ts'
import { ROLE } from './format.ts'

/** Every kind of agent has one mark, the same wherever it is named: the tool of its trade. */
const MARK: Record<Role, string> = {
  interviewer: 'M2.5 3.5h11v7H8L5 13v-2.5H2.5z',
  researcher: 'M6.8 11a4.3 4.3 0 1 0 0-8.6 4.3 4.3 0 0 0 0 8.6zM10 10l3.6 3.6',
  architect: 'M8 2.2a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8zM7.3 4.9L4 13.6M8.7 4.9L12 13.6M5.2 10.2c1.8 1 3.800 1 5.600 0',
  designer: 'M8 1.800l3.600 6.700L9.800 13H6.200L4.400 8.500zM8 2v6.200M8 8.200a.9.9 0 1 0 0 1.800.9.9 0 0 0 0-1.800M5.800 14.500h4.400',
  qa: 'M2.500 4l1.200 1.200L5.800 3M2.500 8.500l1.200 1.200 2.100-2.200M2.500 13l1.200 1.200L5.800 12M8.500 4.200h5M8.500 8.700h5M8.500 13.200h5',
  builder: 'M2 9h5.500v4.500H2zM8.500 9H14v4.500H8.500zM5.200 3.500h5.600V8H5.200z',
  engineer: 'M2 5.500h5.500V10H2zM8.500 5.500H14V10H8.500z',
  helper: 'M8 2.500l5 2.800v5.400l-5 2.800-5-2.800V5.300zM3 5.300l5 2.800 5-2.800M8 8.100v5.400',
  visitor: 'M8 7.600a2.600 2.600 0 1 0 0-5.200 2.600 2.600 0 0 0 0 5.200zM3 13.700c.4-2.900 2.300-4.300 5-4.300s4.600 1.400 5 4.300',
  referee: 'M8 2.200v11.300M5 13.500h6M3 4.500h10M3 4.500L1.500 9h3zM13 4.500L11.500 9h3z',
  reviewer:
    'M4.300 11.300a2.600 2.600 0 1 0 0-5.200 2.600 2.600 0 0 0 0 5.200zM11.700 11.300a2.600 2.600 0 1 0 0-5.200 2.600 2.600 0 0 0 0 5.200zM6.900 8.300c.700-.6 1.500-.6 2.200 0',
  security: 'M8 1.800l5 1.900v4c0 3.200-2 5.300-5 6.500-3-1.200-5-3.300-5-6.500v-4zM5.800 7.800l1.600 1.600 2.900-3.100',
  'design-review':
    'M1.500 8S4 3.800 8 3.800 14.500 8 14.500 8 12 12.200 8 12.200 1.500 8 1.500 8zM8 9.800a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600z',
  historian: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8 4.800V8l2.300 1.500',
}
/** What kind of work it is. Each kind has one colour, wherever it is shown, and never without its mark and its name. */
export const WORK: Record<Role, 'plan' | 'shape' | 'make' | 'check'> = {
  interviewer: 'plan',
  researcher: 'plan',
  architect: 'plan',
  historian: 'plan',
  designer: 'shape',
  visitor: 'shape',
  builder: 'make',
  engineer: 'make',
  helper: 'make',
  qa: 'check',
  referee: 'check',
  reviewer: 'check',
  security: 'check',
  'design-review': 'check',
}
const Tile = ({ d }: { d: string }) => (
  <svg className="agent-mark" viewBox="-3 -3 22 22" aria-hidden="true">
    <path d={d} />
  </svg>
)
export const Trade = ({ role, name }: { role: Role; /** What stands beside the mark instead of the role. */ name?: string }) => (
  <span className={`agent-name w-${WORK[role]}`}>
    <Tile d={MARK[role]} />
    {name ?? ROLE[role]}
  </span>
)
/** What no agent does: the factory itself weighs it, brings it out and keeps an eye on it. And where the owner stands. */
const OWN = {
  release: 'M8 13.500V3M3.800 7.200L8 3l4.200 4.200',
  watch: 'M1.500 8.500h3l2-5 3 9.500 2-4.500h3',
  hold: 'M2.800 8.600l3.500 3.400 6.900-7.600',
  touch: 'M3 8h3.500c3 0 2.500-4 6-4M6.500 8c3 0 2.500 4 6 4',
  you: MARK.visitor,
  factory: 'M2 13.500V7l4 2.500V7l4 2.500V3h4v10.500z',
} as const
/** Only the mark, where the name stands on a line of its own beside it. */
export const Sign = ({ of }: { of: Role | keyof typeof OWN }) =>
  of in OWN ? (
    <span className={`sign-tile${of === 'you' ? ' w-you' : ''}`}>
      <Tile d={OWN[of as keyof typeof OWN]} />
    </span>
  ) : (
    <span className={`sign-tile w-${WORK[of as Role]}`}>
      <Tile d={MARK[of as Role]} />
    </span>
  )
