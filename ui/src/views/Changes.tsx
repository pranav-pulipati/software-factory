import { Fragment, useEffect, useMemo, useState } from 'react'
import type { Commit, ProjectView } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh } from '../store.ts'
import { href } from '../router.ts'
import { plural, short, when } from '../format.ts'
import { ActionError, Confirm, Loading, Problem, useAction, useLoad } from '../ui.tsx'

interface Cell {
  n: number
  text: string
}
interface Row {
  before: Cell | null
  after: Cell | null
  same: boolean
}
interface Hunk {
  title: string
  rows: Row[]
}
interface FileChange {
  path: string
  old: string
  note: string
  added: number
  removed: number
  hunks: Hunk[]
}

/** Reads a git patch into rows with the old and the new text next to each other. */
export function parse(diff: string): FileChange[] {
  const files: FileChange[] = []
  let f: FileChange | null = null,
    h: Hunk | null = null,
    a = 0,
    b = 0,
    left = 0,
    right = 0,
    out: Cell[] = [],
    into: Cell[] = []
  const flush = () => {
    for (let i = 0; i < Math.max(out.length, into.length); i++)
      h!.rows.push({ before: out[i] ?? null, after: into[i] ?? null, same: false })
    out = []
    into = []
  }
  for (const l of diff.split('\n')) {
    if (h && (left > 0 || right > 0)) {
      if (l[0] === '-') {
        out.push({ n: a++, text: l.slice(1) })
        left--
        f!.removed++
      } else if (l[0] === '+') {
        into.push({ n: b++, text: l.slice(1) })
        right--
        f!.added++
      } else if (l[0] !== '\\') {
        flush()
        h.rows.push({ before: { n: a++, text: l.slice(1) }, after: { n: b++, text: l.slice(1) }, same: true })
        left--
        right--
      }
      if (left <= 0 && right <= 0) flush()
      continue
    }
    const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)/.exec(l)
    if (l.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(l)
      f = { path: m?.[2] ?? l.slice(11), old: m?.[1] ?? '', note: '', added: 0, removed: 0, hunks: [] }
      files.push(f)
      h = null
    } else if (at && f) {
      a = +at[1]!
      left = +(at[2] ?? 1)
      b = +at[3]!
      right = +(at[4] ?? 1)
      h = { title: at[5] ?? '', rows: [] }
      f.hunks.push(h)
    } else if (f && !h) {
      if (l.startsWith('new file')) f.note = 'New file'
      else if (l.startsWith('deleted file')) f.note = 'Deleted'
      else if (l.startsWith('rename from')) f.note = `Renamed from ${f.old}`
      else if (l.startsWith('Binary files')) f.note = 'Binary file'
    }
  }
  return files
}

const WIDE = matchMedia('(min-width: 1200px)')
interface Note {
  file: string
  line: number
  side: 'old' | 'new'
  code: string
  text: string
}

/** One commit, to read, comment on line by line, and take back in whole or in part. */
export function Changes({ view, commit }: { view: ProjectView; commit: Commit }) {
  const project = view.project.id
  const { data, error, reload } = useLoad<{ diff: string }>(`/projects/${project}/commits/${commit.sha}`)
  const files = useMemo(() => parse(data?.diff ?? ''), [data])
  const [beside, setBeside] = useState(WIDE.matches)
  const [notes, setNotes] = useState<Note[]>([])
  const [at, setAt] = useState<Omit<Note, 'text'> | null>(null)
  const [draft, setDraft] = useState('')
  const [sent, setSent] = useState('')
  const undoing = useAction()
  const asking = useAction()
  useEffect(() => {
    const f = () => setBeside(WIDE.matches)
    WIDE.addEventListener('change', f)
    return () => WIDE.removeEventListener('change', f)
  }, [])

  const undo = (file?: string, hunk?: number) =>
    undoing.act(async () => {
      const r = await post<{ commit: string; expired: string[] }>(`/projects/${project}/commits/${commit.sha}/undo`, { file, hunk })
      setSent(
        `Undone in a new commit, ${short(r.commit)}. ${r.expired.length ? `${plural(r.expired.length, 'claim')} will be checked again.` : ''}`,
      )
      await refresh()
    })
  const send = () =>
    asking.act(async () => {
      const request = `Review comments on "${commit.subject}" (commit ${short(commit.sha)}):\n\n${notes.map((n) => `- ${n.file}, ${n.side === 'old' ? 'removed line' : 'line'} ${n.line} (\`${n.code.trim().slice(0, 160)}\`): ${n.text}`).join('\n')}`
      await api('POST', `/projects/${project}/changes`, { request })
      setNotes([])
      setSent('Sent. An agent is working on your comments.')
      await refresh()
    })
  const add = () => {
    if (at && draft.trim()) setNotes([...notes, { ...at, text: draft.trim() }])
    setAt(null)
    setDraft('')
  }
  const mark = (file: string, c: Cell, side: 'old' | 'new') => (
    <button
      className="d-line"
      aria-label={`Comment on ${side === 'old' ? 'removed ' : ''}line ${c.n} of ${file}`}
      onClick={() => {
        setAt({ file, line: c.n, side, code: c.text })
        setDraft('')
      }}
    >
      {c.n}
    </button>
  )
  const under = (file: string, r: Row, span: number) => {
    const here = (n: { file: string; line: number; side: string } | null) =>
      !!n && n.file === file && ((n.side === 'old' && r.before?.n === n.line) || (n.side === 'new' && r.after?.n === n.line))
    const mine = notes.filter(here)
    if (!mine.length && !here(at)) return null
    return (
      <tr className="d-note">
        <td colSpan={span}>
          {mine.map((n, i) => (
            <p key={i}>
              {n.text}{' '}
              <button className="quiet" onClick={() => setNotes(notes.filter((x) => x !== n))}>
                Remove
              </button>
            </p>
          ))}
          {here(at) && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                add()
              }}
            >
              <label>
                Comment on line {at!.line}
                <textarea
                  autoFocus
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setAt(null)
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add()
                  }}
                />
              </label>
              <div className="row">
                <button type="submit" disabled={!draft.trim()}>
                  Add comment
                </button>
                <button type="button" className="quiet" onClick={() => setAt(null)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </td>
      </tr>
    )
  }
  const kind = (r: Row, side: 'old' | 'new') =>
    r.same ? '' : side === 'old' ? (r.before ? 'd-del' : 'd-none') : r.after ? 'd-add' : 'd-none'

  return (
    <div className="file-pane changes">
      <div className="file-bar">
        <code>{short(commit.sha)}</code>
        <strong>{commit.subject}</strong>
        <span className="muted">
          {commit.author}, {when(commit.ts)}
        </span>
        <span className="grow" />
        <button aria-pressed={beside} onClick={() => setBeside(!beside)}>
          Side by side
        </button>
        <Confirm confirm="Confirm: undo this commit" disabled={undoing.busy} onConfirm={() => void undo()}>
          Undo commit
        </Confirm>
      </div>
      {error && <Problem error={error} retry={reload} />}
      {!data && !error && <Loading label="Loading changes" />}
      <ActionError error={undoing.error} />
      {sent && (
        <p className="notice" role="status">
          {sent}
        </p>
      )}
      {!!notes.length && (
        <div className="notice review-bar">
          <span>{plural(notes.length, 'comment')} ready. An agent answers them as a small change.</span>
          <button className="primary" disabled={asking.busy} onClick={() => void send()}>
            Send comments
          </button>
          <ActionError error={asking.error} />
        </div>
      )}
      <div className="changes-scroll" tabIndex={0} aria-label="Changes">
        {data && files.length > 1 && (
          <nav aria-label="Changed files">
            <ul>
              {files.map((f, i) => (
                <li key={f.path}>
                  <button className="quiet" onClick={() => document.getElementById(`change-${i}`)?.scrollIntoView()}>
                    {f.path}
                  </button>{' '}
                  <span className="muted">
                    +{f.added} -{f.removed}
                  </span>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {data && !files.length && <p className="muted pad">This commit changes no files.</p>}
        {files.map((f, i) => (
          <section key={f.path} id={`change-${i}`}>
            <header>
              <h3>
                <a href={href(project, 'code', { file: f.path })}>{f.path}</a>
              </h3>
              <span className="muted">
                {f.note ? `${f.note}, ` : ''}+{f.added} -{f.removed}
              </span>
              <span className="grow" />
              <Confirm confirm={`Confirm: undo in ${f.path.split('/').pop()}`} disabled={undoing.busy} onConfirm={() => void undo(f.path)}>
                Undo file
              </Confirm>
            </header>
            {!!f.hunks.length && (
              <table className={beside ? 'beside' : ''}>
                <colgroup>
                  {(beside ? ['n', '', 'n', ''] : ['n', 'n', '']).map((c, x) => (
                    <col key={x} className={c} />
                  ))}
                </colgroup>
                <tbody>
                  {f.hunks.map((h, k) => (
                    <Fragment key={k}>
                      <tr className="d-hunk">
                        <td colSpan={beside ? 4 : 3}>
                          <span>{h.title || `Part ${k + 1}`}</span>
                          {f.hunks.length > 1 && (
                            <Confirm confirm="Confirm: undo this part" disabled={undoing.busy} onConfirm={() => void undo(f.path, k)}>
                              Undo part
                            </Confirm>
                          )}
                        </td>
                      </tr>
                      {h.rows.map((r, n) => (
                        <Fragment key={n}>
                          {beside ? (
                            <tr>
                              <td className="d-n">{r.before && !r.same ? mark(f.path, r.before, 'old') : r.before?.n}</td>
                              <td className={kind(r, 'old')}>
                                <code>{r.before?.text}</code>
                              </td>
                              <td className="d-n">{r.after && mark(f.path, r.after, 'new')}</td>
                              <td className={kind(r, 'new')}>
                                <code>{r.after?.text}</code>
                              </td>
                            </tr>
                          ) : (
                            <>
                              {!r.same && r.before && (
                                <tr>
                                  <td className="d-n">{mark(f.path, r.before, 'old')}</td>
                                  <td className="d-n" />
                                  <td className="d-del">
                                    <code>{r.before.text}</code>
                                  </td>
                                </tr>
                              )}
                              {r.after && (
                                <tr>
                                  <td className="d-n">{r.same ? r.before?.n : ''}</td>
                                  <td className="d-n">{mark(f.path, r.after, 'new')}</td>
                                  <td className={r.same ? '' : 'd-add'}>
                                    <code>{r.after.text}</code>
                                  </td>
                                </tr>
                              )}
                            </>
                          )}
                          {under(f.path, r, beside ? 4 : 3)}
                        </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
