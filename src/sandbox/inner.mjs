// Runs inside the sandbox as its first process. Bridges unix sockets and loopback, then runs the command.
// Plain JavaScript: only jail.mjs is mounted beside it.
import net from 'node:net'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { jail, screen } from './jail.mjs'

const pipe = (listen, dial) =>
  new Promise((ok, no) => {
    const srv = net.createServer((a) => {
      const b = dial()
      a.on('error', () => b.destroy())
      b.on('error', () => a.destroy())
      a.pipe(b)
      b.pipe(a)
    })
    srv.on('error', no)
    srv.listen(listen, ok)
    srv.unref()
  })
const { FACTORY_EGRESS, FACTORY_EXPOSE, FACTORY_OPEN, PORT } = process.env,
  jailed = FACTORY_EXPOSE && !FACTORY_OPEN
for (const k of ['FACTORY_EGRESS', 'FACTORY_EXPOSE', 'FACTORY_OPEN']) delete process.env[k]
// The owner's secrets arrive in a file, because arguments are visible in the process list.
const SECRETS = '/opt/factory/env.json',
  env = existsSync(SECRETS) ? { ...process.env, ...JSON.parse(readFileSync(SECRETS, 'utf8')) } : process.env
if (FACTORY_EGRESS) await pipe({ host: '127.0.0.1', port: 3128 }, () => net.connect(FACTORY_EGRESS))
if (FACTORY_EXPOSE) {
  if (existsSync(FACTORY_EXPOSE)) unlinkSync(FACTORY_EXPOSE)
  await pipe(FACTORY_EXPOSE, () => net.connect(Number(PORT), '127.0.0.1'))
}
// A release answers through a socket that the host dials, so the product itself must not be able to replace it.
const [file, args] = jailed
  ? jail(process.argv[2])
  : FACTORY_OPEN
    ? screen(process.argv.slice(2))
    : [process.argv[2], process.argv.slice(3)]
const child = spawn(file, args, { stdio: 'inherit', env })
// systemd signals the whole group, so a release's product already has its SIGTERM; wait for it to finish.
for (const s of ['SIGTERM', 'SIGINT'])
  process.on(s, () => {
    if (!jailed) child.kill(s)
  })
child.on('error', (e) => {
  console.error(String(e))
  process.exit(127)
})
child.on('exit', (code, sig) => process.exit(code ?? (sig ? 137 : 1)))
