import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../kernel/store.ts'

/** A desktop computer has no such supply, and counts as plugged in. */
export function plugged(at = '/sys/class/power_supply'): boolean {
  const read = (n: string, f: string) => {
    try {
      return readFileSync(join(at, n, f), 'utf8').trim()
    } catch {
      return ''
    }
  }
  let all: string[] = []
  try {
    all = readdirSync(at)
  } catch {}
  const mains = all.filter((n) => read(n, 'type') !== 'Battery' && read(n, 'online') !== '')
  return !mains.length || mains.some((n) => read(n, 'online') === '1')
}
/** Asks the system not to fall asleep by itself. The screen goes dark and locks as always, and closing the lid still puts it to sleep. */
const hold = () => {
  const c = spawn('systemd-inhibit', ['--what=sleep', '--mode=block', '--who=Ptah', '--why=Agents are at work', 'sleep', 'infinity'], {
    stdio: 'ignore',
  })
  c.on('error', () => {})
  return () => void c.kill()
}
/** Keeps the computer awake while agents work, if its owner switched that on and it is plugged in. */
export function keepAwake(s: Store, every = 15_000, take: () => () => void = hold, power = plugged): () => void {
  let release: (() => void) | null = null
  const look = () => {
    const should = s.setting('awake', false) && Number(s.get("SELECT count(*) n FROM sessions WHERE status='running'")!.n) > 0 && power()
    if (should && !release) release = take()
    else if (!should && release) {
      release()
      release = null
    }
  }
  look()
  const t = setInterval(look, every).unref()
  return () => {
    clearInterval(t)
    release?.()
  }
}
