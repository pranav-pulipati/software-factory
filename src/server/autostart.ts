import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'

const NAME = 'software-factory.service',
  FILE = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'systemd/user', NAME)
/** One word of a unit file: quoted, with the characters systemd would expand escaped. */
const word = (s: string) => `"${s.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%').replaceAll('$', '$$$$')}"`

/** The unit that starts Factory when its owner signs in. Only settings of Factory itself go into it, never a key. */
export function unitText(o: { node: string; cli: string; path: string; env: Record<string, string | undefined> }) {
  for (const s of [o.node, o.cli, o.path, ...Object.values(o.env)])
    if (s && /[\r\n]/.test(s)) throw new Error('A path with a line break cannot be started by systemd')
  const env = Object.entries({ PATH: o.path, ...o.env }).filter((x): x is [string, string] => !!x[1])
  return `[Unit]
Description=Factory

[Service]
ExecStart=${word(o.node)} ${word(o.cli)} serve
${env.map(([k, v]) => `Environment=${word(`${k}=${v}`).replaceAll('$$', '$')}`).join('\n')}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
`
}

export function autostart(on: boolean, cli: string) {
  const ctl = (...a: string[]) => execFileSync('systemctl', ['--user', ...a], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' })
  if (!on) {
    if (!existsSync(FILE)) return 'Factory does not start by itself.'
    ctl('disable', NAME)
    rmSync(FILE)
    ctl('daemon-reload')
    return 'Factory no longer starts by itself. If it is running now, it goes on running.'
  }
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(
    FILE,
    unitText({
      node: process.execPath,
      cli,
      path: process.env.PATH ?? '',
      env: { FACTORY_HOME: process.env.FACTORY_HOME, FACTORY_PORT: process.env.FACTORY_PORT },
    }),
  )
  ctl('daemon-reload')
  ctl('enable', NAME)
  return `Factory and your live products now start when you sign in.\nStart it now with: systemctl --user start ${NAME}\nTake it back with: factory autostart off`
}
export const startsItself = () => existsSync(FILE)
