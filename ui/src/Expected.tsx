import type { Expected } from '../../src/kernel/types.ts'
import { money } from './format.ts'
import { useLoad } from './ui.tsx'

const time = (s: number) => (s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : `${(s / 3600).toFixed(1).replace('.0', '')} h`)
const span = (a: string, b: string) => (a === b ? a : `${a} to ${b}`)
/** What work like this took here before, said before it is begun. Nothing is said until there is enough to go by. */
export function Usually({ of }: { of: 'first' | 'change' }) {
  const { data } = useLoad<Record<'first' | 'change', Expected | null>>('/expected', 0),
    x = data?.[of]
  return x ? (
    <span className="usually">
      {of === 'first' ? 'A first version' : 'A change'} usually costs {span(money(x.costUsd[0]), money(x.costUsd[1]))} and takes{' '}
      {span(time(x.seconds[0]), time(x.seconds[1]))}, going by your last {x.of}.
    </span>
  ) : null
}
