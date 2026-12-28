import type { Role } from '../../src/kernel/types.ts'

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
