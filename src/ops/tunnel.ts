import { spawn } from 'node:child_process'
import net from 'node:net'
import { checkTarget, ssh } from './remote.ts'

const VIEWERS = [4900, 4901, 4902, 4903]
const free = (port: number) =>
  new Promise<boolean>((ok) => {
    const s = net.createServer()
    s.once('error', () => ok(false))
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)))
  })

/**
 * Brings a Ptah that runs on another computer to this one, through the owner's own ssh and nothing else: there it goes
 * on listening on its loopback address only. The port is the same on both sides, so its rules about who may ask hold.
 */
export async function tunnelTo(
  host: string,
  port: number,
  /** Products that run there, which are only known once Ptah has been asked. */ live: (token: string) => Promise<number[]>,
): Promise<{ token: string; over: Promise<void>; close: () => void }> {
  checkTarget({ host, port })
  if (!(await free(port)))
    throw new Error(
      `Port ${port} is taken here, probably by the Ptah of this computer. Give the other one its own port, there: FACTORY_PORT=${port + 1} ptah autostart on. Then: ptah open ${host} ${port + 1}`,
    )
  const t = await ssh(host, ['cat', '.local/share/software-factory/token'])
  if (t.code)
    throw new Error(
      /no such file/i.test(t.err)
        ? `Ptah has not been started on ${host} yet`
        : `ssh could not reach ${host}: ${t.err.trim().split('\n').at(-1)?.slice(0, 300) ?? ''}`,
    )
  const token = t.out.trim()
  if (!/^[\w-]{20,100}$/.test(token)) throw new Error(`What ${host} gave is no key of Ptah`)
  const through = (ports: number[], strict: boolean) =>
    spawn(
      'ssh',
      [
        ...['-N', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15', '-o', `ExitOnForwardFailure=${strict ? 'yes' : 'no'}`],
        ...ports.flatMap((x) => ['-L', `127.0.0.1:${x}:127.0.0.1:${x}`]),
        '--',
        host,
      ],
      { stdio: 'ignore' },
    )
  const main = through([port], true),
    all = [main]
  let gone = false
  const over = new Promise<void>((ok) => {
      main.once('error', () => ok())
      main.once('close', () => ok())
    }).then(() => {
      gone = true
    }),
    close = () => all.forEach((x) => x.kill())
  try {
    for (let n = 0; ; n++) {
      const answers = await fetch(`http://127.0.0.1:${port}/api/state`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      }).catch(() => null)
      if (answers?.ok) break
      if (gone || n === 40 || answers) throw new Error(`Ptah does not answer on ${host}. Start it there: ptah autostart on`)
      await new Promise((ok) => setTimeout(ok, 250))
    }
    // A product whose port is taken here is left out: its page in Ptah still works.
    const more = [...new Set([...VIEWERS, ...(await live(token).catch(() => []))])].filter((x) => x !== port),
      open = (await Promise.all(more.map(async (x) => ((await free(x)) ? [x] : [])))).flat()
    if (open.length) {
      const x = through(open, false)
      x.on('error', () => {})
      all.push(x)
    }
  } catch (e) {
    close()
    throw e
  }
  return { token, over, close }
}
