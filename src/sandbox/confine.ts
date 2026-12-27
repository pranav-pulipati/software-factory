import {
  chmodSync,
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

/** Resolves a path inside `root`, following symlinks, and refuses to leave it or touch git metadata. */
export function confine(root: string, path: string): string {
  const base = realpathSync(root),
    full = resolve(base, path.replace(/^\/work\/?/, './'))
  let probe = full
  for (;;) {
    try {
      probe = realpathSync(probe) + full.slice(probe.length)
      break
    } catch {
      const up = dirname(probe)
      if (up === probe) break
      probe = up
    }
  }
  const rel = relative(base, probe)
  if (rel.startsWith('..') || resolve(base, rel) !== probe) throw new Error('path is outside the workspace')
  if (rel.split('/').includes('.git')) throw new Error('git metadata is off limits')
  return probe
}
/** Writes below `root` without ever following a symlink, in any component. */
export function writeInside(root: string, rel: string, content: string | Buffer) {
  const parts = rel.split('/')
  if (!rel || parts.some((x) => x === '' || x === '.' || x === '..' || x === '.git')) throw new Error(`${rel}: that path is not allowed`)
  let at = root
  for (const p of parts.slice(0, -1)) {
    at = join(at, p)
    mkdirSync(at, { recursive: true })
    if (!lstatSync(at).isDirectory()) throw new Error(`${relative(root, at)} is a symbolic link, not a directory`)
  }
  const fd = openSync(join(at, parts.at(-1)!), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644)
  try {
    writeFileSync(fd, content)
  } finally {
    closeSync(fd)
  }
}
/** Reads a file that sandboxed code may have written: regular files only, never through a symlink. */
export function readUntrusted(path: string, max = 20e6): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const s = fstatSync(fd)
    if (!s.isFile() || s.size > max) throw new Error('not an acceptable file')
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}
/** Reads a file below `root` without following a symlink in any component. */
export function readInside(root: string, rel: string, max?: number): Buffer {
  const parts = rel.split('/')
  if (parts.some((x) => x === '' || x === '.' || x === '..')) throw new Error(`${rel}: that path is not allowed`)
  let at = root
  for (const p of parts.slice(0, -1)) {
    at = join(at, p)
    if (!lstatSync(at).isDirectory()) throw new Error(`${relative(root, at)} is not a directory`)
  }
  return readUntrusted(join(at, parts.at(-1)!), max)
}
/** Gives the owner access to everything below `path` again. Sandboxed code can leave entries that even their owner cannot open or remove. Links are not followed. */
export function unlock(path: string) {
  const s = lstatSync(path, { throwIfNoEntry: false })
  if (!s) return
  const want = s.isDirectory() ? 0o700 : s.isFile() ? 0o600 : 0
  if ((s.mode & want) !== want) chmodSync(path, (s.mode & 0o777) | want)
  if (s.isDirectory()) for (const f of readdirSync(path)) unlock(join(path, f))
}
/** Removes a tree that sandboxed code may have written, whatever permissions it left behind. */
export function clear(path: string) {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    unlock(path)
    rmSync(path, { recursive: true, force: true })
  }
}
