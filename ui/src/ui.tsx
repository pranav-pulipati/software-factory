import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ClaimState } from '../../src/kernel/types.ts'
import { ApiError, get, request } from './api.ts'
import { STATE_WORD } from './format.ts'

/** Proof marks differ by shape before colour: seal with tick, half disc, square with cross, dashed ring. */
export function Mark({ state, label = true }: { state: ClaimState; label?: boolean }) {
  return (
    <svg
      className={`mark mark-${state}`}
      viewBox="0 0 16 16"
      role="img"
      aria-label={label ? STATE_WORD[state] : undefined}
      aria-hidden={label ? undefined : true}
    >
      {label && <title>{STATE_WORD[state]}</title>}
      {state === 'proven' && (
        <>
          <circle className="fill" cx="8" cy="8" r="7.25" />
          <path className="cut" d="M4.6 8.3l2.3 2.3 4.5-4.8" />
        </>
      )}
      {state === 'stale' && (
        <>
          <circle className="ring" cx="8" cy="8" r="6.5" />
          <path className="fill" d="M8 1.5a6.5 6.5 0 0 1 0 13z" />
        </>
      )}
      {state === 'refuted' && (
        <>
          <rect className="fill" x="1" y="1" width="14" height="14" rx="2.5" />
          <path className="cut" d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" />
        </>
      )}
      {state === 'unproven' && <circle className="ring dashed" cx="8" cy="8" r="6.5" />}
    </svg>
  )
}

export function Tally({ counts }: { counts: Record<ClaimState, number> }) {
  const shown = (['proven', 'stale', 'refuted', 'unproven'] as const).filter((s) => counts[s] > 0)
  if (!shown.length) return <span className="muted">No requirements yet</span>
  return (
    <span className="tally">
      {shown.map((s) => (
        <span key={s}>
          <Mark state={s} label={false} />
          {counts[s]} {STATE_WORD[s].toLowerCase()}
        </span>
      ))}
    </span>
  )
}

export function Icon({
  name,
}: {
  name:
    | 'check'
    | 'inbox'
    | 'ask'
    | 'warn'
    | 'gear'
    | 'rule'
    | 'plan'
    | 'look'
    | 'close'
    | 'search'
    | 'pause'
    | 'play'
    | 'activity'
    | 'reload'
    | 'open'
    | 'back'
    | 'chevron'
    | 'plus'
    | 'point'
    | 'send'
    | 'sidebar'
    | 'phone'
    | 'branch'
    | 'go'
    | 'act'
    | 'product'
    | 'file'
    | 'grid'
    | 'people'
    | 'clock'
    | 'flow'
    | 'met'
    | 'change'
    | 'design'
    | 'code'
    | 'pulse'
    | 'map'
}) {
  const d = {
    met: 'M2.500 4.200l1.300 1.300 2.200-2.400M2.500 10.700L3.800 12 6 9.600M8.800 4.500h4.700M8.800 11h4.700',
    change: 'M8 2.800v5.400M5.300 5.500h5.400M5.300 12.500h5.400',
    design:
      'M8 13.800a5.800 5.800 0 1 1 5.800-5.800c0 1.900-1.300 2.500-2.700 2.500H9.800c-1.200 0-1.500 1-.9 1.700.6.800.1 1.600-.9 1.600zM5.200 8.200v.1M6.500 5.300v.1M9.600 5.200v.1',
    code: 'M5.500 4.500L2 8l3.500 3.500M10.500 4.500L14 8l-3.500 3.500',
    pulse: 'M2 9.200a6 6 0 1 1 12 0M8 9.500l2.600-3M4.200 12.800h7.600',
    map: 'M4.200 13.500v-11M4.200 9.500c0-3 7-1.500 7-5M11.200 4.300a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3z',
    grid: 'M2.8 2.8h4v4h-4zM9.200 2.800h4v4h-4zM2.800 9.200h4v4h-4zM9.200 9.200h4v4h-4z',
    people:
      'M6 7.600a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600zM1.800 13c.2-2.300 1.900-3.600 4.200-3.600s4 1.300 4.200 3.600M10.600 3.200a2.200 2.200 0 0 1 0 4.200M12 9.700c1.400.4 2.200 1.600 2.300 3.300',
    clock: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 4.800V8l2.300 1.500',
    flow: 'M1.800 3h4.400v3.400H1.800zM9.800 9.600h4.400V13H9.800zM6.200 4.700h3.600c1.300 0 2.200.9 2.200 2.200v2.700',
    inbox: 'M2.5 9.5l2-6h7l2 6v3h-11zM2.5 9.5h3.2l.8 1.5h3l.8-1.5h3.2',
    ask: 'M5.6 6a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1 .8-1 1.6M8 12.4v.2',
    gear: 'M8 5.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 0 0 0-4.8M8 1.6v2M8 12.4v2M1.6 8h2M12.4 8h2M3.5 3.5l1.4 1.4M11.1 11.1l1.4 1.4M12.5 3.5l-1.4 1.4M4.9 11.1l-1.4 1.4',
    warn: 'M8 2.2L14.2 13H1.8zM8 6.4v3M8 11.2v.2',
    rule: 'M4 2.5h8v11l-4-2.6-4 2.6z',
    plan: 'M3.5 2.5h9v11h-9zM6 5.5h4M6 8h4M6 10.5h2.5',
    look: 'M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8zM8 9.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
    check: 'M3 8.500l3.200 3.200L13 4.800',
    close: 'M4 4l8 8M12 4l-8 8',
    search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM11 11l3 3',
    pause: 'M5.5 3.5v9M10.5 3.5v9',
    play: 'M5 3.5l7 4.5-7 4.5z',
    activity: 'M2 8h3l2-5 3 10 2-5h2',
    reload: 'M13 8a5 5 0 1 1-1.5-3.6M12 2v3H9',
    open: 'M9 3h4v4M13 3L7.5 8.5M12 9.5V13H3V4h3.5',
    back: 'M10 3L5 8l5 5',
    chevron: 'M6 3l5 5-5 5',
    plus: 'M8 3v10M3 8h10',
    send: 'M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2',
    sidebar: 'M2.5 3.5h11v9h-11zM6.5 3.5v9',
    branch:
      'M2 8h3.5M5.5 8C8.5 8 7.5 3.5 11 3.5M5.5 8C8.5 8 7.5 12.5 11 12.5M11.2 3.5a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0zM11.2 12.5a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z',
    go: 'M3 8h9.5M9 4.5L12.5 8 9 11.5',
    act: 'M9 1.8L3.8 9H8l-1 5.2L12.2 7H8z',
    product: 'M2.5 3.5h11v9h-11zM2.5 6.3h11',
    file: 'M4 2h5l3 3v9H4zM9 2v3h3',
    phone: 'M5.5 1.8h5a1 1 0 0 1 1 1v10.4a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1zM7.2 12h1.6',
    point: 'M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  }[name]
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="loading" role="status">
      <span className="sr">{label}</span>
      <i />
      <i />
      <i />
      <i />
    </div>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  )
}
export function Problem({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{error}</p>
      {retry && <button onClick={retry}>Try again</button>}
    </div>
  )
}

export interface Loaded<T> {
  data: T | null
  error: string | null
  reload: () => void
}
/** What was last read, so that a page that was open before is there at once while it is read again. */
const had = new Map<string, unknown>()
/** Fetch a resource; keeps the old value while refetching, refetches when `version` changes. */
export function useLoad<T>(path: string | null, version: unknown = 0): Loaded<T> {
  const [result, setResult] = useState<{ path: string; data: T | null; error: string | null }>({ path: '', data: null, error: null })
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!path) return
    let live = true
    get<T>(path).then(
      (fresh) => {
        // What says the same stays the same, so that nothing on the page is made again for it.
        const old = had.get(path) as T | undefined,
          data = old !== undefined && JSON.stringify(old) === JSON.stringify(fresh) ? old : fresh
        had.delete(path)
        had.set(path, data)
        if (had.size > 80) had.delete(had.keys().next().value!)
        if (live) setResult({ path, data, error: null })
      },
      (e: unknown) =>
        live && setResult((r) => ({ path, data: r.path === path ? r.data : null, error: e instanceof Error ? e.message : String(e) })),
    )
    return () => {
      live = false
    }
  }, [path, version, n])
  const reload = useCallback(() => setN((x) => x + 1), [])
  const same = result.path === path
  return { data: same ? result.data : (path && (had.get(path) as T | undefined)) || null, error: same ? result.error : null, reload }
}

/** Run an owner action with a busy flag and the server's own error sentence. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const act = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      if (live.current) setError(e instanceof ApiError || e instanceof Error ? e.message : String(e))
      return false
    } finally {
      if (live.current) setBusy(false)
    }
  }, [])
  return { busy, error, act }
}

export const ActionError = ({ error }: { error: string | null }) =>
  error ? (
    <p className="action-error" role="alert">
      {error}
    </p>
  ) : null

/** A button that asks a second time before doing something that changes what is live. */
export function Confirm({
  children,
  confirm,
  onConfirm,
  disabled,
  className,
}: {
  children: ReactNode
  confirm: string
  onConfirm: () => void
  disabled?: boolean
  className?: string
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 5000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <button
      className={`${className ?? ''}${armed ? ' armed' : ''}`}
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false)
          onConfirm()
        } else setArmed(true)
      }}
    >
      {armed ? confirm : children}
    </button>
  )
}

/** Evidence files need the bearer token, so they are fetched and shown from a blob URL. */
export function Artifact({ project, name }: { project: string; name: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const image = /\.(png|jpe?g|webp|gif)$/i.test(name)
  useEffect(() => {
    let live = true,
      made = ''
    request('GET', `/projects/${project}/artifacts/${encodeURIComponent(name)}`)
      .then((r) => r.blob())
      .then((b) => {
        if (!live) return
        made = URL.createObjectURL(b)
        setUrl(made)
      })
      .catch(() => live && setError(true))
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [project, name])
  if (error) return <p className="muted">{name} could not be loaded.</p>
  if (!url) return <p className="muted">Loading {name}</p>
  return image ? (
    <a href={url} download={name} className="shot">
      <img src={url} alt={`Screenshot recorded by the test, ${name}`} />
    </a>
  ) : (
    <a href={url} download={name}>
      Download {name}
    </a>
  )
}

/** Text in which people and agents marked names of code with backticks. */
export const coded = (text: string): ReactNode => text.split('`').map((t, i) => (i % 2 ? <code key={i}>{t}</code> : t))
