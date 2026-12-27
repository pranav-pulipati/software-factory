import { useEffect, useMemo, useRef, useState } from 'react'
import type { DesignEdit, DesignToken, DesignView, ProjectView } from '../../../src/kernel/types.ts'
import { get, post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { when, words } from '../format.ts'
import { ActionError, Confirm, Empty, Icon, Loading, Problem, useAction, useLoad } from '../ui.tsx'

interface Node {
  fid: string
  label: string
  depth: number
}
interface Selected {
  refresh?: boolean
  fid: string
  path: { fid: string; label: string }[]
  computed: Record<string, string>
  text: string | null
}

const WIDTHS = [
  { id: 'desktop', px: 1280 },
  { id: 'tablet', px: 820 },
  { id: 'phone', px: 390 },
] as const

const FIELDS: { title: string; props: { css: string; label: string; kind?: 'color' | 'select'; options?: string[] }[] }[] = [
  {
    title: 'Type',
    props: [
      { css: 'font-size', label: 'Size' },
      { css: 'font-weight', label: 'Weight', kind: 'select', options: ['300', '400', '500', '600', '700', '800'] },
      { css: 'text-align', label: 'Alignment', kind: 'select', options: ['left', 'center', 'right', 'justify', 'start'] },
    ],
  },
  {
    title: 'Colour',
    props: [
      { css: 'color', label: 'Text', kind: 'color' },
      { css: 'background-color', label: 'Background', kind: 'color' },
    ],
  },
  {
    title: 'Space and size',
    props: [
      { css: 'padding', label: 'Padding' },
      { css: 'margin', label: 'Margin' },
      { css: 'gap', label: 'Gap' },
      { css: 'width', label: 'Width' },
      { css: 'height', label: 'Height' },
    ],
  },
  {
    title: 'Surface',
    props: [
      { css: 'border-radius', label: 'Radius' },
      { css: 'border', label: 'Border' },
      { css: 'box-shadow', label: 'Shadow' },
      { css: 'opacity', label: 'Opacity' },
    ],
  },
]

/** A colour input only speaks #rrggbb. */
function hex(v: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  if (/^rgba\([^)]*,\s*0\)$/.test(v) || v === 'transparent') return '#ffffff'
  const m = v.match(/^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/)
  return m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : null
}

function Field({
  label,
  value,
  placeholder,
  onChange,
  color,
  options,
}: {
  label: string
  value: string
  placeholder: string
  onChange: (v: string) => void
  color?: boolean
  options?: string[] | undefined
}) {
  const shown = value || placeholder
  return (
    <label className="prop">
      <span>{label}</span>
      {color && (
        <input type="color" aria-label={`${label} picker`} value={hex(shown) ?? '#000000'} onChange={(e) => onChange(e.target.value)} />
      )}
      {options ? (
        <select value={shown} onChange={(e) => onChange(e.target.value)}>
          {!options.includes(shown) && <option value={shown}>{shown}</option>}
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : (
        <input type="text" aria-label={label} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  )
}

function Frame({
  url,
  edit,
  edits,
  tokens,
  width,
  selected,
  onSelected,
  onTree,
  title,
}: {
  url: string
  edit: boolean
  edits: DesignEdit[]
  tokens: Record<string, string>
  width: number
  selected: string | null
  onSelected: (s: Selected | null) => void
  onTree: (t: Node[]) => void
  title: string
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(0)
  const [box, setBox] = useState({ w: width, h: 600 })
  const send = (m: object) => frame.current?.contentWindow?.postMessage({ factory: 1, ...m }, '*')

  useEffect(() => {
    const listen = (e: MessageEvent) => {
      // The frame is sandboxed with an opaque origin, so the source window is the only identity to trust.
      if (!frame.current || e.source !== frame.current.contentWindow || e.data?.factory !== 1) return
      if (e.data.f === 'tree') onTree(e.data.tree as Node[])
      if (e.data.f === 'ready') {
        onTree(e.data.tree as Node[])
        setReady((n) => n + 1)
      }
      if (e.data.f === 'selected') onSelected(e.data.fid ? (e.data as Selected) : null)
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [onSelected, onTree])

  useEffect(() => {
    if (ready) send({ f: 'mode', edit })
  }, [edit, ready])
  useEffect(() => {
    if (ready) send({ f: 'apply', edits, tokens })
  }, [edits, tokens, ready])
  useEffect(() => {
    if (ready) send({ f: 'select', fid: selected })
  }, [selected, ready])

  useEffect(() => {
    const o = new ResizeObserver(([e]) => e && setBox({ w: e.contentRect.width, h: e.contentRect.height }))
    o.observe(holder.current!)
    return () => o.disconnect()
  }, [])
  // The frame keeps its true viewport width and is scaled down to fit, so breakpoints stay honest.
  const scale = Math.min(1, box.w / width)
  return (
    <div className="frame-holder" ref={holder}>
      <div style={{ width: width * scale, height: box.h }}>
        <iframe
          ref={frame}
          title={title}
          sandbox="allow-scripts allow-forms"
          src={url}
          style={{ width, height: box.h / scale, transform: `scale(${scale})` }}
        />
      </div>
    </div>
  )
}
const noop = () => {}
const NO_EDITS: DesignEdit[] = []
const NO_TOKENS: Record<string, string> = {}

function Compare({ current, version, width }: { current: DesignView; version: number; width: number }) {
  const shown = [current.versions.find((v) => v.version === version), current.versions.find((v) => v.version === current.version)]
  return (
    <div className="compare">
      {shown.map(
        (v, i) =>
          v && (
            <figure key={v.version}>
              <figcaption>
                Version {v.version}
                {i ? ', current' : ''}
              </figcaption>
              <Frame
                title={`Version ${v.version}`}
                url={v.url}
                edit={false}
                edits={NO_EDITS}
                tokens={NO_TOKENS}
                width={width}
                selected={null}
                onSelected={noop}
                onTree={noop}
              />
            </figure>
          ),
      )}
    </div>
  )
}

/** Unsaved edits survive a trip to another view. */
const pending = new Map<string, { edits: Record<string, DesignEdit>; tokens: Record<string, string> }>()

export default function Design({ view }: { view: ProjectView }) {
  const { events } = useStore()
  const id = view.project.id
  const designEvents = events.filter((e) => e.type.startsWith('design.')).length
  const { data, error, reload } = useLoad<DesignView>(view.hasDesign ? `/projects/${id}/design` : null, designEvents)
  const [saved, setSaved] = useState<DesignView | null>(null)
  const design = saved && data && saved.version > data.version ? saved : data

  const [edit, setEdit] = useState(true)
  const [width, setWidth] = useState<number>(
    () => WIDTHS[/\b(phone|mobile)[- ]first\b/i.test(`${view.blueprint?.summary} ${view.project.idea}`) ? 2 : 0].px,
  )
  const [tree, setTree] = useState<Node[]>([])
  const [sel, setSel] = useState<Selected | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, DesignEdit>>(() => pending.get(id)?.edits ?? {})
  const [tokens, setTokens] = useState<Record<string, string>>(() => pending.get(id)?.tokens ?? {})
  useEffect(() => {
    pending.set(id, { edits, tokens })
  }, [id, edits, tokens])
  const [tab, setTab] = useState<'element' | 'tokens' | 'people' | 'versions'>('element')
  const [layers, setLayers] = useState(false)
  const [compare, setCompare] = useState<number | null>(null)
  const [ask, setAsk] = useState('')
  const [asked, setAsked] = useState(false)
  const [note, setNote] = useState('')
  const { busy, error: failed, act } = useAction()
  const list = useMemo(() => Object.values(edits), [edits])
  const dirty = list.length + Object.keys(tokens).length
  const onSelected = useMemo(
    () => (s: Selected | null) => {
      setSel(s)
      setTarget(s?.fid ?? null)
      if (s && !s.refresh) setTab('element')
    },
    [],
  )

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setTarget(null)
        setSel(null)
        setCompare(null)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  if (!view.hasDesign)
    return (
      <div className="page">
        <Empty title="No prototype">
          <p>A prototype appears here when the design step has run. Some products, such as command line tools and services, have none.</p>
        </Empty>
      </div>
    )
  if (!design) return error ? <Problem error={error} retry={reload} /> : <Loading label="Loading design" />

  const change = (css: string, value: string) => {
    if (!sel) return
    setEdits((all) => {
      const cur = all[sel.fid] ?? { fid: sel.fid, styles: {} }
      const styles = { ...cur.styles }
      if (value) styles[css] = value
      else delete styles[css]
      const next = { ...cur, styles }
      const out = { ...all, [sel.fid]: next }
      if (!Object.keys(styles).length && next.text === undefined) delete out[sel.fid]
      return out
    })
  }
  const setText = (text: string) =>
    sel && setEdits((all) => ({ ...all, [sel.fid]: { fid: sel.fid, styles: all[sel.fid]?.styles ?? {}, text } }))
  const save = () =>
    void act(async () => {
      const next = await post<DesignView>(`/projects/${id}/design/edit`, { edits: list, ...(Object.keys(tokens).length ? { tokens } : {}) })
      setSaved(next)
      setEdits({})
      setTokens({})
      reload()
    })
  const discard = () => {
    setEdits({})
    setTokens({})
  }
  const awaiting = view.attention.some((a) => a.kind === 'approve-design')
  const decide = (approved: boolean) =>
    void act(async () => {
      await post(`/projects/${id}/approve`, { what: 'design', approved, ...(note.trim() && !approved ? { note: note.trim() } : {}) })
      setNote('')
      await refresh()
      reload()
    })

  return (
    <div className={`design${layers ? '' : ' wide'}`}>
      <div className="design-bar">
        <button className="key icon-button" aria-pressed={layers} aria-label="Elements" title="Elements" onClick={() => setLayers(!layers)}>
          <Icon name="sidebar" />
        </button>
        <div className="segmented" role="group" aria-label="Mode">
          <button aria-pressed={edit} onClick={() => setEdit(true)}>
            Edit
          </button>
          <button
            aria-pressed={!edit}
            onClick={() => {
              setEdit(false)
              setSel(null)
              setTarget(null)
            }}
          >
            Interact
          </button>
        </div>
        <div className="segmented" role="group" aria-label="Viewport width">
          {WIDTHS.map((w) => (
            <button key={w.id} aria-pressed={width === w.px} title={`${w.px} px`} onClick={() => setWidth(w.px)}>
              {words(w.id)}
            </button>
          ))}
        </div>
        <span className="muted" title={design.note}>
          Version {design.version}
          {design.approved ? ', approved' : ''}
          {design.note ? `. ${design.note}` : ''}
        </span>
        <span className="grow" />
        {dirty > 0 && (
          <>
            <button onClick={discard}>Discard edits</button>
            <button className="primary" disabled={busy} onClick={save}>
              Save edits
            </button>
          </>
        )}
        {!design.approved && (
          <button className={dirty ? '' : 'primary'} disabled={busy || dirty > 0} onClick={() => decide(true)}>
            Approve design
          </button>
        )}
      </div>
      <ActionError error={failed} />

      {layers && (
        <nav className="layers" aria-label="Elements">
          <h2>Elements</h2>
          <ul>
            {tree.map((n) => (
              <li key={n.fid}>
                <button
                  style={{ paddingInlineStart: 8 + n.depth * 12 }}
                  aria-pressed={target === n.fid}
                  disabled={!edit}
                  onClick={() => setTarget(n.fid)}
                >
                  {n.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <div className="canvas">
        {compare !== null ? (
          <>
            <button className="compare-close" onClick={() => setCompare(null)}>
              Close comparison
            </button>
            <Compare current={design} version={compare} width={width} />
          </>
        ) : (
          <Frame
            title="Prototype"
            url={design.url}
            edit={edit}
            edits={list}
            tokens={tokens}
            width={width}
            selected={edit ? target : null}
            onSelected={onSelected}
            onTree={setTree}
          />
        )}
        {sel && edit && compare === null && (
          <nav className="crumbs" aria-label="Selected element">
            {sel.path.map((p, i) => (
              <button key={p.fid} aria-current={i === sel.path.length - 1 ? 'true' : undefined} onClick={() => setTarget(p.fid)}>
                {p.label}
              </button>
            ))}
          </nav>
        )}
      </div>

      <aside className="inspector" aria-label="Design panel">
        <div className="tabs" role="group" aria-label="Panel">
          {(['element', 'tokens', 'people', 'versions'] as const).map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {words(t)}
            </button>
          ))}
        </div>

        {tab === 'element' && (
          <>
            {!sel && (
              <p className="muted">
                {edit
                  ? 'Click something in the prototype, or pick it from the element list, to change it.'
                  : 'Switch to Edit to change elements.'}
              </p>
            )}
            {sel && (
              <>
                <h3>{sel.path.at(-1)?.label}</h3>
                {sel.text !== null && (
                  <label className="field">
                    Text
                    <textarea rows={2} value={edits[sel.fid]?.text ?? sel.text} onChange={(e) => setText(e.target.value)} />
                  </label>
                )}
                {FIELDS.map((g) => (
                  <fieldset key={g.title}>
                    <legend>{g.title}</legend>
                    {g.props.map((p) => (
                      <Field
                        key={p.css}
                        label={p.label}
                        color={p.kind === 'color'}
                        options={p.options}
                        value={edits[sel.fid]?.styles[p.css] ?? ''}
                        placeholder={sel.computed[p.css] ?? ''}
                        onChange={(v) => change(p.css, v)}
                      />
                    ))}
                  </fieldset>
                ))}
              </>
            )}
            <form
              className="field wish-well"
              onSubmit={(e) => {
                e.preventDefault()
                if (ask.trim())
                  void act(() => post(`/projects/${id}/design/ask`, { request: ask.trim(), ...(sel ? { fid: sel.fid } : {}) })).then(
                    (ok) => {
                      if (ok) {
                        setAsk('')
                        setAsked(true)
                      }
                    },
                  )
              }}
            >
              <label htmlFor="ask-design">{sel ? 'Describe a change to this element' : 'Describe a change to the design'}</label>
              <textarea
                id="ask-design"
                rows={3}
                placeholder={sel ? 'Calmer, and a little larger' : 'What should be different?'}
                value={ask}
                onChange={(e) => {
                  setAsk(e.target.value)
                  setAsked(false)
                }}
              />
              <button className="primary" disabled={busy || !ask.trim() || dirty > 0}>
                Ask for change
              </button>
              {dirty > 0 && <small className="muted">Save or discard your edits first.</small>}
              {asked && <small role="status">Sent. A new version appears here when it is ready.</small>}
            </form>
            {awaiting && (
              <div className="field">
                <label htmlFor="design-note">Or send the design back</label>
                <textarea
                  id="design-note"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="What should change?"
                />
                <button disabled={busy || !note.trim() || dirty > 0} onClick={() => decide(false)}>
                  Ask for changes
                </button>
              </div>
            )}
          </>
        )}

        {tab === 'tokens' &&
          (design.tokens.length ? (
            (['color', 'size', 'font', 'other'] as DesignToken['kind'][]).map((kind) => {
              const group = design.tokens.filter((t) => t.kind === kind)
              return group.length === 0 ? null : (
                <fieldset key={kind}>
                  <legend>{{ color: 'Colours', size: 'Sizes', font: 'Fonts', other: 'Other' }[kind]}</legend>
                  {group.map((t) => (
                    <Field
                      key={t.name}
                      label={t.name.replace(/^--/, '')}
                      color={kind === 'color'}
                      value={tokens[t.name] ?? ''}
                      placeholder={t.value}
                      onChange={(v) =>
                        setTokens((all) => {
                          const n = { ...all, [t.name]: v }
                          if (!v || v === t.value) delete n[t.name]
                          return n
                        })
                      }
                    />
                  ))}
                </fieldset>
              )
            })
          ) : (
            <p className="muted">This design declares no tokens.</p>
          ))}

        {tab === 'people' && (
          <div className="walked">
            {design.tried ? (
              <>
                <p className="muted">
                  They tried version {design.tried.version} {when(design.tried.at)}, knowing only what a friend would tell them.{' '}
                  {design.version > design.tried.version ? 'What gave them trouble went to the designer.' : ''}
                </p>
                {design.tried.people.map((x) => (
                  <section key={x.id}>
                    <h3>{x.who}</h3>
                    <p className="muted">
                      Got {x.goals.filter((g) => g.reached).length} of {x.goals.length} things done
                    </p>
                    {x.troubles.length > 0 && (
                      <ul className="entries">
                        {(['stops', 'slows', 'jars'] as const)
                          .flatMap((w) => x.troubles.filter((t) => t.weight === w))
                          .map((t, i) => (
                            <li key={i}>
                              <details>
                                <summary>
                                  {{ stops: 'Would have given up', slows: 'Lost time', jars: 'Felt wrong' }[t.weight]}
                                  <small>{t.where}</small>
                                </summary>
                                <p>{t.what}</p>
                              </details>
                            </li>
                          ))}
                      </ul>
                    )}
                  </section>
                ))}
              </>
            ) : (
              <p className="muted">
                Three agents play people who have never seen the product: on a phone, with only the keyboard, and with everything enlarged.
                They tell you where they got stuck.
              </p>
            )}
            <button
              disabled={busy || dirty > 0 || view.runs.some((r) => r.workflow === 'design-try' && ['queued', 'running'].includes(r.status))}
              onClick={() =>
                void act(async () => {
                  await post(`/projects/${id}/design/try`)
                  await refresh()
                })
              }
            >
              {design.tried ? 'Let people try this version' : 'Let people try it'}
            </button>
            {view.runs.some((r) => r.workflow === 'design-try' && ['queued', 'running'].includes(r.status)) && (
              <small role="status">People are trying it. This takes a few minutes.</small>
            )}
          </div>
        )}

        {tab === 'versions' && (
          <ul className="entries">
            {[...design.versions].reverse().map((v) => (
              <li key={v.version}>
                <div className="task-head">
                  <h3>Version {v.version}</h3>
                  <span className="muted">{when(v.ts)}</span>
                </div>
                <p>{v.note}</p>
                <p className="muted">By {v.author}</p>
                {v.version !== design.version && (
                  <div className="row">
                    <button aria-pressed={compare === v.version} onClick={() => setCompare(v.version)}>
                      Compare
                    </button>
                    <Confirm
                      confirm="Confirm restore"
                      disabled={busy}
                      onConfirm={() =>
                        void act(async () => {
                          await post(`/projects/${id}/design/restore`, { version: v.version })
                          discard()
                          setSaved(await get<DesignView>(`/projects/${id}/design`))
                          setCompare(null)
                          reload()
                        })
                      }
                    >
                      Restore version
                    </Confirm>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  )
}
