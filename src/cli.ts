import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { begin, door, follow, outcome, productAt, settled, working } from './follow.ts'
import { serveMcp, toolsFor } from './mcp.ts'
import { createApp, HOME } from './app.ts'
import { desktop, notify, type Send } from './server/notify.ts'
import { messenger } from './server/connections.ts'
import { createServer, ownerToken } from './server/server.ts'
import { Extensions } from './agents/extensions.ts'
import { fitness } from './server/ready.ts'
import { keepAwake } from './server/awake.ts'
import { tunnelTo } from './ops/tunnel.ts'
import { autostart, startsItself } from './server/autostart.ts'

const PORT = Number(process.env.FACTORY_PORT ?? 4600),
  base = `http://127.0.0.1:${PORT}`
const [command = 'help', ...rest] = process.argv.slice(2)
/** Splits what follows the command into options and words. An option it does not know is an error, never part of a request. */
function take(...known: string[]) {
  const on = rest.filter((x) => x.startsWith('--')),
    odd = on.find((x) => !known.includes(x))
  if (odd)
    throw new Error(
      `ptah ${command} does not know the option ${odd.slice(0, 60)}. ${known.length ? `It knows ${known.join(' and ')}. ` : ''}Put a text with options in it between quotes`,
    )
  return { on: (x: string) => on.includes(x), words: rest.filter((x) => !x.startsWith('--')) }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('cli.ts')
  } catch {
    return false
  }
}

const here = () => door(base, ownerToken(HOME)),
  api = (method: string, path: string, body?: unknown) => here().api(method, path, body)
const WINDOW = join(import.meta.dirname, '../window/window.py'),
  PYTHON = '/usr/bin/python3'
/** Whether this machine can show Ptah in a window of its own, through which the desktop is seen. */
const windowed = () =>
  !!(process.env['WAYLAND_DISPLAY'] || process.env['DISPLAY']) &&
  existsSync(PYTHON) &&
  existsSync(WINDOW) &&
  spawnSync(PYTHON, ['-I', '-c', 'import PySide6.QtWebEngineWidgets, PySide6.QtNetwork'], { stdio: 'ignore', timeout: 15000 }).status === 0
/** Opens the control centre at a page of it: in its own window, or else in a browser. */
function openAt(route: string, browserOnly = false, at = base, token = ownerToken(HOME)): void {
  const url = `${at}/#token=${token}&at=${encodeURIComponent(route)}`
  if (!browserOnly && windowed()) {
    // The address holds the token, so it goes in where no list of processes shows it.
    const w = spawn(PYTHON, ['-I', WINDOW, '-'], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
    w.on('error', () => openAt(route, true, at, token))
    w.stdin.on('error', () => {})
    w.stdin.end(`${url}\n`)
    w.unref()
    return
  }
  const browser = ['/usr/bin/brave-browser', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find(existsSync)
  spawn(browser ?? 'xdg-open', browser ? [`--app=${url}`] : [url], { detached: true, stdio: 'ignore' })
    .on('error', () => {})
    .unref()
}
const commands: Record<string, () => Promise<void>> = {
  async serve() {
    const lock = join(HOME, 'pid'),
      pid = existsSync(lock) ? Number(readFileSync(lock, 'utf8')) : 0
    if (pid && pid !== process.pid && alive(pid)) throw new Error(`Ptah is already running (process ${pid}). Open it with: ptah open`)
    const app = await createApp(),
      token = ownerToken(HOME),
      web = createServer(app, token, PORT)
    await new Promise<void>((ok, no) => {
      web.server.once('error', no)
      web.server.listen(PORT, '127.0.0.1', ok)
    })
    writeFileSync(lock, String(process.pid))
    await app.ops.resume()
    const n = app.engine.recover()
    app.factory.nameThem()
    let looking = false
    const file = join(HOME, 'config.json'),
      quiet = existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).notify === false,
      away = messenger(app, app.ops.vault),
      both: Send = (...x) => {
        away(...x)
        return quiet ? undefined : desktop(...x)
      },
      unnotify = notify(app, openAt, both)
    setInterval(() => {
      if (!looking) {
        looking = true
        void app.factory.follow().finally(() => {
          looking = false
        })
      }
    }, 8000).unref()
    let abroad = false
    setInterval(() => {
      if (!abroad) {
        abroad = true
        app.factory.orders.tick()
        void Promise.all([app.factory.github.look(), app.factory.linear.look()]).finally(() => {
          abroad = false
        })
      }
    }, 60_000).unref()
    console.log(`Ptah is running at ${base}${n ? `. Resumed ${n} interrupted ${n === 1 ? 'run' : 'runs'}` : ''}.\nOpen it with: ptah open`)
    const sleepy = keepAwake(app.store)
    let closing = false
    const stop = async () => {
      if (closing) return
      closing = true
      unnotify()
      sleepy()
      web.close()
      await app.close()
      rmSync(lock, { force: true })
      process.exit(0)
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
  },
  /** With a server: the Ptah that runs there, for as long as this command does. */
  async open() {
    const {
      words: [host, port],
    } = take()
    if (!host) {
      await api('GET', '/state')
      openAt('')
      return
    }
    const n = Number(port ?? PORT),
      at = `http://127.0.0.1:${n}`,
      t = await tunnelTo(host, n, async (token) => {
        const { projects } = await door(at, token).api('GET', '/state')
        return projects.flatMap((c: any) => Number(/^http:\/\/127\.0\.0\.1:(\d+)/.exec(c.liveUrl ?? '')?.[1] ?? 0) || [])
      })
    for (const s of ['SIGINT', 'SIGTERM'] as const)
      process.on(s, () => {
        t.close()
        process.exit(0)
      })
    openAt('', false, at, t.token)
    console.log(`This is the Ptah on ${host}. Its work goes on there without this window or this computer. Ctrl+C ends the connection.`)
    await t.over
    t.close()
    throw new Error(`The connection to ${host} ended`)
  },
  async new() {
    const { on, words } = take('--autonomous', '--research'),
      idea = words.join(' ')
    const p = await api('POST', '/projects', { idea, autonomy: on('--autonomous') ? 'autonomous' : 'guided', research: on('--research') })
    console.log(p.id)
  },
  async add() {
    const { on, words } = take('--autonomous')
    console.log(
      (await api('POST', '/projects', { path: resolve(words[0] ?? '.'), autonomy: on('--autonomous') ? 'autonomous' : 'guided' })).id,
    )
  },
  async status() {
    for (const c of (await api('GET', '/state')).projects) {
      const n = c.counts
      console.log(
        `${c.project.id}  ${c.phase}  ${n.proven}/${n.proven + n.stale + n.refuted + n.unproven} requirements met  $${c.costUsd.toFixed(2)}${c.liveUrl ? `  ${c.liveUrl}` : ''}`,
      )
      if (c.activity) console.log(`  ${c.activity}`)
      for (const a of c.attention) console.log(`  needs you: ${a.title}`)
    }
  },
  async change() {
    const {
      words: [p, ...words],
    } = take()
    console.log((await api('POST', `/projects/${p}/changes`, { request: words.join(' ') })).run)
  },
  /** Asks for a change from inside a repository and stays with it. What is typed meanwhile goes to the engineer. */
  async do() {
    const { words } = take(),
      request = words.join(' ').trim(),
      d = here()
    if (!request) throw new Error('Say what should change: ptah do "what you want"')
    const stop = new AbortController()
    let at = await productAt(d, '.'),
      now: { project: string; run: string } | null = null
    const watch = async (project: string, run: string, after: number) => {
      now = { project, run }
      return follow(d, project, run, after, (t, e) => console.log(`${new Date(e.ts).toTimeString().slice(0, 8)}  ${t}`), stop.signal)
    }
    process.on('SIGINT', () => {
      stop.abort()
      console.log(`\nThe work goes on without this window.${now ? ` See it with: ptah open, or stop it there` : ''}`)
      process.exit(0)
    })
    const typed = process.stdin.isTTY ? createInterface({ input: process.stdin }) : null
    typed?.on('line', (text) => {
      if (!text.trim() || !now) return
      const { project, run } = now
      void working(d, project, run)
        .then((s) => {
          if (!s) throw new Error('Nobody is working at this moment. Say it again in a while')
          return d.api('POST', `/projects/${project}/sessions/${s.id}/message`, { text })
        })
        .catch((e) => console.log(`          ${e.message}`))
    })
    if (!at) {
      console.log('Ptah does not know this repository yet. It reads it once, which takes 5 to 15 minutes; then it starts on the change.')
      let top = resolve('.')
      while (!existsSync(join(top, '.git')) && top !== '/') top = resolve(top, '..')
      const p = (await d.api('POST', '/projects', { path: top, autonomy: 'guided' })).id,
        r = (await d.api('GET', `/projects/${p}`)).runs.find((x: any) => x.workflow === 'import')
      if ((await watch(p, r.id, 0)) !== 'done') throw new Error(await outcome(d, p, r.id))
      at = await productAt(d, '.')
    }
    if (at!.project.settings.source?.dirty) console.log('You have changes that are not committed. They are not part of this work.')
    const w = await begin(d, at!.project.id, request)
    if (typed) console.log('Type to talk to the engineer. Ctrl+C leaves the work running.\n')
    const ended = await watch(at!.project.id, w.run, w.after)
    typed?.close()
    if (ended === 'done') await settled(d, at!.project.id, w.run)
    console.log(`\n${await outcome(d, at!.project.id, w.run)}`)
    process.exit(0)
  },
  /** For Claude Code and other agents: hand work to the factory from inside a conversation. */
  async mcp() {
    await serveMcp(toolsFor(here(), process.cwd()), process.stdin, process.stdout)
    process.exit(0)
  },
  /** The owner does not want a delivered change: the newest one of this repository, or the one that is named. */
  async 'take-back'() {
    const {
        words: [change],
      } = take(),
      d = here(),
      at = await productAt(d, '.')
    if (!at) throw new Error('Ptah does not know this repository')
    const p = at.project.id,
      all: any[] = (await d.api('GET', `/projects/${p}`)).changes,
      x = change ? all.find((c) => c.id === change) : all.filter((c) => c.status === 'delivered').at(-1)
    if (!x) throw new Error(change ? 'There is no such change' : 'There is no finished change to take back')
    await d.api('POST', `/projects/${p}/changes/${x.id}/take-back`, {})
    console.log(`Taken back: ${x.title}`)
    if (x.data?.branch)
      console.log(`Its branch ${x.data.branch} is still in your repository. Remove it with: git branch -D ${x.data.branch}`)
  },
  async deploy() {
    const {
      words: [p, host, port],
    } = take()
    console.log((await api('POST', `/projects/${p}/deploy`, { host, port: Number(port ?? 8080) })).run)
  },
  async claims() {
    const {
        words: [p],
      } = take(),
      v = await api('GET', `/projects/${p}`)
    for (const c of v.map.capabilities) {
      console.log(c.title)
      for (const x of c.claims) console.log(`  ${x.state.padEnd(8)}  ${x.title}`)
    }
  },
  /** Shows what is waiting for the owner. With --yes it is accepted: the recommended answers, the blueprint or the design. */
  async approve() {
    const {
        on,
        words: [p],
      } = take('--yes'),
      v = await api('GET', `/projects/${p}`),
      plan = v.proposal ?? v.blueprint,
      waiting = v.attention.map((a: any) => a.kind)
    if (waiting.includes('questions')) {
      for (const q of v.questions.filter((x: any) => !x.answer)) console.log(`${q.question}\n  recommended: ${q.recommended}`)
      if (on('--yes')) await api('POST', `/projects/${p}/answers`, { answers: {} })
    } else if (waiting.includes('approve-blueprint')) {
      const had = new Map<string, string>(
          v.proposal ? v.blueprint.capabilities.flatMap((c: any) => c.claims.map((x: any) => [x.id, x.statement])) : [],
        ),
        now = plan.capabilities.flatMap((c: any) => c.claims)
      for (const x of now) if (had.get(x.id) !== x.statement) console.log(`${had.has(x.id) ? 'changed' : 'new    '}  ${x.statement}`)
      for (const [id, s] of had) if (!now.some((x: any) => x.id === id)) console.log(`removed  ${s}`)
      if (on('--yes')) await api('POST', `/projects/${p}/approve`, { what: 'blueprint', approved: true })
    } else if (waiting.includes('approve-design')) {
      console.log(`Look at the prototype first: ${base}/#/${p}/design`)
      if (on('--yes')) await api('POST', `/projects/${p}/approve`, { what: 'design', approved: true })
    } else {
      console.log('Nothing is waiting for you')
      return
    }
    console.log(on('--yes') ? '\nApproved' : `\nAccept with: ptah approve ${p} --yes`)
  },
  async autostart() {
    const {
      words: [what],
    } = take()
    if (what && what !== 'on' && what !== 'off') throw new Error('Say on or off: ptah autostart on')
    console.log(
      what
        ? autostart(what === 'on', join(import.meta.dirname, 'cli.ts'))
        : startsItself()
          ? 'Ptah starts when you sign in.'
          : 'Ptah does not start by itself. Change it with: ptah autostart on',
    )
  },
  async extensions() {
    const x = new Extensions(HOME)
    mkdirSync(join(HOME, 'guides'), { recursive: true })
    try {
      const all = await x.status()
      for (const e of all)
        console.log(`${e.ok ? 'ok     ' : 'FAILED '}  ${e.kind}  ${e.name}  (${e.roles.join(', ')})\n         ${e.detail.slice(0, 300)}`)
      if (!all.length) console.log('None yet.')
    } finally {
      x.close()
    }
    console.log(
      `\nServers: ${join(HOME, 'extensions.json')}\nGuides:  ${join(HOME, 'guides')}/<name>/SKILL.md\nHow to write them: docs/EXTENDING.md`,
    )
  },
  async doctor() {
    for (const x of await fitness(HOME)) console.log(`${x.ok ? 'ok     ' : 'MISSING'}  ${x.what}${x.ok ? '' : `. ${x.cure}`}`)
  },
  async help() {
    console.log(
      'ptah serve                                  run the factory\nptah open                                   open the interface\nptah open <ssh host> [port]                 open the Ptah that runs on your server\nptah new "idea" [--autonomous] [--research]  start a product\nptah extensions                              check your MCP servers and guides\nptah add [folder]                           bring in an existing repository\nptah status                                 what is happening\nptah do "request"                            ask for a change to the repository you are in, and stay with it\nptah mcp                                     let Claude Code or an editor hand work to Ptah: claude mcp add ptah -- ptah mcp\nptah take-back [change]                      undo the newest finished change of this repository, with its requirements\nptah change <project> "request"              ask for a change; several can be under way at once\nptah claims <project>                       what it promises, and what is proven\nptah approve <project> [--yes]              see what is waiting for you, and accept it\nptah deploy <project> <ssh host> [port]     put the live version on your server, as a container\nptah autostart on|off                       start Ptah and your live products when you sign in\nptah doctor                                 check this machine',
    )
  },
}
try {
  await (commands[command] ?? commands.help)!()
} catch (e: any) {
  console.error(e.message)
  process.exit(1)
}
