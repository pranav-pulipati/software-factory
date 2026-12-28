import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const CREDS = '/usr/bin/systemd-creds'
/** The system's own encryption, bound to this computer and this account. It asks nobody for a password, so products can start by themselves. */
const creds = (verb: 'encrypt' | 'decrypt', input: Buffer | string): Buffer =>
  execFileSync(CREDS, [verb, '--user', '--name=ptah', '-', '-'], {
    input,
    timeout: 20_000,
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 1e7,
  })

/**
 * Values that nobody reads back. They lie encrypted in `<name>.sealed`; a copy of the disk or a backup is worth nothing elsewhere.
 * Whatever runs as the owner can still have them opened, which docs/SECURITY.md says. Without systemd-creds the file is kept as
 * before, readable by the owner alone, and `sealed` tells so.
 */
export class Vault {
  #known = new Map<string, { at: number; values: Record<string, string> }>()
  #able: boolean | null = null
  get sealed(): boolean {
    if (this.#able === null)
      try {
        this.#able = existsSync(CREDS) && creds('decrypt', creds('encrypt', 'x')).toString() === 'x'
      } catch {
        this.#able = false
      }
    return this.#able
  }
  /** `file` is the plain one of earlier versions, such as secrets.json. What still lies there is encrypted when it is first read. */
  read(file: string): Record<string, string> {
    const sealed = `${file}.sealed`,
      f = existsSync(sealed) ? sealed : file
    if (!existsSync(f)) return {}
    const at = statSync(f).mtimeMs,
      have = this.#known.get(f)
    if (have?.at === at) return { ...have.values }
    const values = JSON.parse((f === sealed ? creds('decrypt', readFileSync(f)) : readFileSync(f)).toString('utf8'))
    if (f === file && this.sealed) this.write(file, values)
    else this.#known.set(f, { at, values })
    return { ...values }
  }
  write(file: string, values: Record<string, string>) {
    mkdirSync(dirname(file), { recursive: true })
    const f = this.sealed ? `${file}.sealed` : file
    if (!Object.keys(values).length) {
      rmSync(file, { force: true })
      rmSync(`${file}.sealed`, { force: true })
      return
    }
    const text = JSON.stringify(values),
      body = this.sealed ? creds('encrypt', text) : Buffer.from(text)
    // The plain file goes only after what replaces it was opened again and found right.
    if (this.sealed && creds('decrypt', body).toString('utf8') !== text) throw new Error('The secret could not be encrypted')
    writeFileSync(`${f}.new`, body, { mode: 0o600 })
    chmodSync(`${f}.new`, 0o600)
    renameSync(`${f}.new`, f)
    if (f !== file) rmSync(file, { force: true })
    this.#known.set(f, { at: statSync(f).mtimeMs, values: { ...values } })
  }
}
