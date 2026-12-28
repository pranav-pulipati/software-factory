import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import type { Commit, ProjectView } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { go, href } from '../router.ts'
import type { Route } from '../router.ts'
import { plural, short, when } from '../format.ts'
import { titles } from '../sentences.ts'
import { ActionError, Empty, Icon, Loading, Problem, useAction, useLoad } from '../ui.tsx'
import { Changes } from './Changes.tsx'
import { createEditor, goToLine } from './editor.ts'

/** Unsaved text survives switching files and views. */
const Terminal = lazy(() => import('./Terminal.tsx'))
const drafts = new Map<string, string>()
window.addEventListener('beforeunload', (e) => {
  if (drafts.size) e.preventDefault()
})

interface Dir {
  dirs: Map<string, Dir>
  files: string[]
}
function nest(paths: string[]): Dir {
  const root: Dir = { dirs: new Map(), files: [] }
  for (const p of paths) {
    const parts = p.split('/')
    let d = root
    for (const part of parts.slice(0, -1)) {
      let next = d.dirs.get(part)
      if (!next) d.dirs.set(part, (next = { dirs: new Map(), files: [] }))
      d = next
    }
    d.files.push(p)
  }
  return root
}

function Tree({ dir, project, open, depth }: { dir: Dir; project: string; open: string | null; depth: number }) {
  return (
    <ul>
      {[...dir.dirs].sort().map(([name, d]) => (
        <li key={name}>
          <details open={depth === 0 || !!open?.includes(`${name}/`)}>
            <summary style={{ paddingInlineStart: 8 + depth * 12 }}>
              <Icon name="chevron" />
              {name}
            </summary>
            <Tree dir={d} project={project} open={open} depth={depth + 1} />
          </details>
        </li>
      ))}
      {[...dir.files].sort().map((f) => (
        <li key={f}>
          <a
            style={{ paddingInlineStart: 24 + depth * 12 }}
            href={href(project, 'code', { file: f })}
            aria-current={f === open ? 'true' : undefined}
          >
            {f.split('/').pop()}
            {drafts.has(`${project}:${f}`) && <span className="muted"> edited</span>}
          </a>
        </li>
      ))}
    </ul>
  )
}

function FilePane({
  view,
  path,
  head,
  line,
  chosen,
}: {
  view: ProjectView
  path: string
  head: number
  line: number | null
  /** Somebody asked for this file, so the list shows where it is. */ chosen: boolean
}) {
  const project = view.project.id
  const key = `${project}:${path}`
  const file = useLoad<{ content: string; binary: boolean }>(`/projects/${project}/file?path=${encodeURIComponent(path)}`, head)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (chosen) document.querySelector('.tree [aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [path, chosen])
  const [dirty, setDirty] = useState(drafts.has(key))
  const [saved, setSaved] = useState<{ commit: string; expired: string[] } | null>(null)
  const { busy, error, act } = useAction()
  const base = useRef('')
  const save = useRef(() => {})
  const names = titles(view)

  save.current = () => {
    const content = drafts.get(key)
    if (content === undefined || busy) return
    void act(async () => {
      const r = await api<{ commit: string; expired: string[] }>('PUT', `/projects/${project}/file`, { path, content })
      base.current = content
      if (drafts.get(key) === content) {
        drafts.delete(key)
        setDirty(false)
      }
      setSaved(r)
      await refresh()
    })
  }

  const content = file.data && !file.data.binary ? file.data.content : null
  const editor = useRef<ReturnType<typeof createEditor> | null>(null)
  const replace = (text: string) => editor.current?.dispatch({ changes: { from: 0, to: editor.current.state.doc.length, insert: text } })
  useEffect(
    () => () => {
      editor.current?.destroy()
      editor.current = null
    },
    [],
  )
  useEffect(() => {
    if (content === null || !box.current) return
    base.current = content
    if (!editor.current) {
      editor.current = createEditor(
        box.current,
        path,
        drafts.get(key) ?? content,
        (text) => {
          if (text === base.current) drafts.delete(key)
          else drafts.set(key, text)
          setDirty(text !== base.current)
          setSaved((s) => (text === base.current ? s : null))
        },
        () => save.current(),
      )
      editor.current.focus()
      // The file changed underneath: take the new text unless there is a draft to keep.
    } else if (!drafts.has(key) && editor.current.state.doc.toString() !== content) replace(content)
  }, [content, key, path])
  useEffect(() => {
    if (editor.current && line && content !== null) goToLine(editor.current, line)
  }, [content, line])

  return (
    <div className="file-pane">
      <div className="file-bar">
        <code>{path}</code>
        <span className="muted">{dirty ? 'Unsaved' : ''}</span>
        <span className="grow" />
        {dirty && (
          <button
            onClick={() => {
              drafts.delete(key)
              setDirty(false)
              replace(base.current)
            }}
          >
            Discard changes
          </button>
        )}
        <button className="primary" disabled={!dirty || busy} onClick={() => save.current()} title="Save and commit (Ctrl S)">
          {busy ? 'Saving' : 'Save file'}
        </button>
      </div>
      <ActionError error={error} />
      {saved && (
        <div className="notice" role="status">
          <p>
            Committed as <code>{short(saved.commit)}</code>.{' '}
            {saved.expired.length ? `Proof expired for ${plural(saved.expired.length, 'claim')}:` : 'No proof expired.'}
          </p>
          {saved.expired.length > 0 && (
            <ul>
              {saved.expired.map((c) => (
                <li key={c}>
                  <a href={href(project, 'promises', { claim: c })}>{names.get(c) ?? c}</a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {file.error && <Problem error={file.error} retry={file.reload} />}
      {!file.data && !file.error && <Loading label="Loading file" />}
      {file.data?.binary && <p className="muted pad">This is a binary file, so it cannot be edited here.</p>}
      {content !== null && <div className="editor" ref={box} />}
    </div>
  )
}

interface Found {
  commit: string | null
  current: boolean
  running: boolean
  ok: boolean
  output: string
  places: { file: string; line: number; text: string }[]
  refuted: { id: string; title: string; summary: string }[]
}
function Problems({ project, found }: { project: string; found: Found }) {
  if (!found.commit) return <p className="muted pad">Nothing has been built yet.</p>
  return (
    <div className="problems">
      <p className="muted">
        {found.running
          ? 'Checking your last change. These results are from before it.'
          : found.current
            ? 'From the current code. Every edit is built and tried again by itself.'
            : `From an earlier version, ${short(found.commit)}.`}
      </p>
      {found.ok && !found.refuted.length && <p>The build and the tests pass, and no requirement is broken.</p>}
      {!!found.places.length && (
        <ul>
          {found.places.map((x) => (
            <li key={`${x.file}:${x.line}`}>
              <a href={href(project, 'code', { file: x.file, line: x.line })}>
                {x.file}, line {x.line}
              </a>{' '}
              <code>{x.text}</code>
            </li>
          ))}
        </ul>
      )}
      {!!found.refuted.length && (
        <ul>
          {found.refuted.map((x) => (
            <li key={x.id}>
              <a href={href(project, 'promises', { claim: x.id })}>{x.title}</a> <span className="muted">{x.summary}</span>
            </li>
          ))}
        </ul>
      )}
      {!found.ok && (
        <details open={!found.places.length}>
          <summary>Full output</summary>
          <pre tabIndex={0}>{found.output}</pre>
        </details>
      )}
    </div>
  )
}

function Search({ project, head, current }: { project: string; head: number; current: Route }) {
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 200)
    return () => clearTimeout(t)
  }, [text])
  const { data, error } = useLoad<{ total: number; found: { file: string; line: number; text: string }[] }>(
    q ? `/projects/${project}/search?q=${encodeURIComponent(q)}` : null,
    head,
  )
  const files = [...new Set(data?.found.map((f) => f.file) ?? [])]
  return (
    <div className="search">
      <input
        type="search"
        autoFocus
        aria-label="Find text in every file"
        placeholder="Find in every file"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p className="action-error">{error}</p>}
      {q && data && (
        <p className="muted" role="status">
          {data.total
            ? `${plural(data.total, 'line')} in ${plural(files.length, 'file')}${data.total > data.found.length ? `, the first ${data.found.length} shown` : ''}`
            : 'Nothing found'}
        </p>
      )}
      {q &&
        files.map((f) => (
          <section key={f}>
            <h3 title={f}>{f}</h3>
            <ul>
              {data!.found
                .filter((x) => x.file === f)
                .map((x) => (
                  <li key={x.line}>
                    <a
                      href={href(project, 'code', { file: f, line: x.line })}
                      aria-current={current.file === f && current.line === x.line ? 'true' : undefined}
                    >
                      <small>{x.line}</small>
                      <code>{x.text.trim()}</code>
                    </a>
                  </li>
                ))}
            </ul>
          </section>
        ))}
    </div>
  )
}

export default function Code({ view, route }: { view: ProjectView; route: Route }) {
  const project = view.project.id
  const { events } = useStore()
  // Commits follow evidence, task and run events; refetch when those move.
  const head = events.filter((e) => /^(evidence|task|run|proof|code)\./.test(e.type)).at(-1)?.seq ?? 0
  const tree = useLoad<string[]>(`/projects/${project}/tree`, head)
  const commits = useLoad<Commit[]>(`/projects/${project}/commits`, head)
  const [side, setSide] = useState<'files' | 'search' | 'history'>(route.commit ? 'history' : 'files')
  const opening = useAction()
  const [below, setBelow] = useState<'terminal' | 'problems' | null>(null)
  const terminal = below === 'terminal'
  const problems = useLoad<Found>(`/projects/${project}/problems`, head)
  const count = problems.data ? problems.data.refuted.length + (problems.data.ok ? 0 : Math.max(1, problems.data.places.length)) : 0
  const root = useMemo(() => nest(tree.data ?? []), [tree.data])
  const gone = !!route.file && !!tree.data && !tree.data.includes(route.file) && !drafts.has(`${project}:${route.file}`)
  // A repository introduces itself: until a file is chosen, its own readme is open.
  const file = route.file ?? tree.data?.find((f) => /^readme\.md$/i.test(f)) ?? null
  const commit = side === 'history' ? (commits.data?.find((c) => c.sha === route.commit) ?? null) : null
  useEffect(() => {
    if (route.commit) setSide('history')
    else if (route.file) setSide((s) => (s === 'history' ? 'files' : s))
  }, [route.file, route.commit])

  return (
    <div className={`code${below ? ' with-terminal' : ''}${route.file || commit ? ' picked' : ''}`}>
      <aside aria-label="Repository">
        <div className="tabs" role="group" aria-label="Sidebar">
          <button aria-pressed={side === 'files'} onClick={() => setSide('files')}>
            Files
          </button>
          <button aria-pressed={side === 'search'} onClick={() => setSide('search')}>
            Search
          </button>
          <button aria-pressed={side === 'history'} onClick={() => setSide('history')}>
            History
          </button>
        </div>
        <div className="side-scroll">
          {side === 'files' &&
            (tree.error ? (
              <Problem error={tree.error} retry={tree.reload} />
            ) : !tree.data ? (
              <Loading label="Loading files" />
            ) : tree.data.length ? (
              <div className="tree">
                <Tree dir={root} project={project} open={file} depth={0} />
              </div>
            ) : (
              <p className="muted pad">The repository is empty.</p>
            ))}
          {side === 'search' && <Search project={project} head={head} current={route} />}
          {side === 'history' &&
            (commits.error ? (
              <Problem error={commits.error} retry={commits.reload} />
            ) : !commits.data ? (
              <Loading label="Loading history" />
            ) : commits.data.length ? (
              <ul className="commits">
                {commits.data.map((c) => (
                  <li key={c.sha}>
                    <button aria-pressed={route.commit === c.sha} onClick={() => go(href(project, 'code', { commit: c.sha }))}>
                      <span>{c.subject}</span>
                      <small>
                        {short(c.sha)}, {when(c.ts)}, {plural(c.files, 'file')}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted pad">No commits yet.</p>
            ))}
        </div>
        <div className="repo">
          <button disabled={opening.busy} onClick={() => void opening.act(() => post(`/projects/${project}/open-editor`))}>
            Open in editor
          </button>
          <p className="muted" title={view.repoPath}>
            <bdi>{view.repoPath}</bdi>
          </p>
          <ActionError error={opening.error} />
        </div>
      </aside>
      <div className="code-main">
        <a className="key to-files" href={href(project, 'code')}>
          <Icon name="back" />
          {side === 'history' ? 'History' : 'Files'}
        </a>
        {commit ? (
          <Changes key={commit.sha} view={view} commit={commit} />
        ) : gone && side !== 'history' ? (
          <Empty title="This file no longer exists">
            <p>It was removed or renamed. Its earlier versions are in History.</p>
          </Empty>
        ) : file && side !== 'history' ? (
          <FilePane key={file} view={view} path={file} head={head} line={route.line} chosen={!!route.file} />
        ) : (
          <Empty title={side === 'history' ? 'Choose a commit' : 'Choose a file'}>
            <p>
              {side !== 'history'
                ? 'Saving a file commits it and tells you which requirements need proving again.'
                : 'Its changes show here.'}
            </p>
          </Empty>
        )}
      </div>
      <div className="code-terminal">
        <div className="row below-bar">
          <button className="quiet" aria-expanded={terminal} onClick={() => setBelow(terminal ? null : 'terminal')}>
            {terminal ? 'Close terminal' : 'Open terminal'}
          </button>
          <button className="quiet" aria-expanded={below === 'problems'} onClick={() => setBelow(below === 'problems' ? null : 'problems')}>
            Problems{count ? <span className="count-bad">{count}</span> : null}
          </button>
          {problems.data?.running && (
            <span className="muted" role="status">
              Checking your last change
            </span>
          )}
        </div>
        {below === 'problems' && problems.data && <Problems project={project} found={problems.data} />}
        {terminal && (
          <Suspense fallback={<Loading label="Loading terminal" />}>
            <Terminal project={project} />
          </Suspense>
        )}
      </div>
    </div>
  )
}
