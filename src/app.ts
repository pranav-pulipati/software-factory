import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { Broker } from './agents/broker.ts'
import { ClaudeProvider } from './agents/claude.ts'
import { OpenAIProvider } from './agents/openai.ts'
import type { Provider } from './agents/provider.ts'
import { Engine } from './engine/engine.ts'
import { Factory } from './factory/factory.ts'
import { Workforce } from './factory/workforce.ts'
import { Store } from './kernel/store.ts'
import { Operations } from './ops/operations.ts'

export const HOME = process.env.FACTORY_HOME ?? join(homedir(), '.local/share/software-factory')

/** Extra OpenAI-compatible providers: config.json { "providers": [{ "name", "baseUrl", "apiKeyEnv" }] }. Keys stay in the environment. */
function configured(home: string): Provider[] {
  const f = join(home, 'config.json')
  const own = existsSync(f)
    ? ((JSON.parse(readFileSync(f, 'utf8')).providers ?? []) as {
        name: string
        baseUrl: string
        apiKeyEnv?: string
        pricePerMTok?: { input: number; output: number }
      }[])
    : []
  return [{ name: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }, ...own].map(
    (p) => new OpenAIProvider({ ...p, apiKey: 'apiKeyEnv' in p && p.apiKeyEnv ? process.env[p.apiKeyEnv] : undefined }),
  )
}

/** Wires the modules together. Tests pass scripted providers; nothing else differs. */
export async function createApp(home = HOME, providers?: Provider[], signInEvery = 5000) {
  const store = new Store(join(home, 'factory.db')),
    engine = new Engine(store),
    broker = new Broker()
  await broker.listen()
  const ops = new Operations(store, home),
    key = () => ops.vault.read(join(home, 'keys.json'))['anthropic'],
    workforce = new Workforce(store, providers ?? [new ClaudeProvider(broker, undefined, key), ...configured(home)], home)
  const factory = new Factory({ store, engine, workforce, ops, home })
  ops.onIncident = (project, incident, detail) => {
    if (store.project(project)?.settings.autonomy !== 'autonomous') return
    factory.requestChange(
      project,
      `A production incident needs a permanent fix. Find the root cause, fix it, and add an automated test that would have caught it. Keep all existing claims.\n\n${detail}`,
      'operations',
    )
    store.emit(project, 'incident.investigating', { id: incident }, 'operations')
  }
  // When somebody else signs in to Claude Code, work that waited for the old plan goes on at once.
  const signedIn = () =>
    statSync(join(process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'), '.credentials.json'), { throwIfNoEntry: false })?.mtimeMs
  let since = signedIn()
  const watch = setInterval(() => {
    const now = signedIn()
    if (now !== since) {
      since = now
      workforce.forgetCapacity()
      engine.wake()
    }
  }, signInEvery).unref()
  return {
    home,
    store,
    engine,
    workforce,
    ops,
    factory,
    broker,
    async close() {
      clearInterval(watch)
      factory.close()
      await engine.stop()
      workforce.extensions.close()
      ops.close()
      broker.close()
      store.close()
    },
  }
}
