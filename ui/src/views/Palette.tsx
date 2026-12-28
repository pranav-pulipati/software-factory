import type { ComponentProps, ReactNode } from 'react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { api, post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { VIEWS, go, href, HALLS } from '../router.ts'
import { HALL, hallHref } from '../Top.tsx'
import type { Route } from '../router.ts'
import { called } from '../format.ts'
import { LABEL, VIEW_SIGN } from '../places.ts'
import { been } from '../steps.ts'
import { finds } from '../matching.ts'
import { Small } from './Home.tsx'
import { ActionError, Icon, Mark, useAction, useLoad } from '../ui.tsx'
import { brief } from '../../../src/kernel/text.ts'
import type { ClaimState } from '../../../src/kernel/types.ts'
import { Modal } from './Panel.tsx'
import { designed } from './AtWork.tsx'

const SIGN = { Been: 'clock', View: 'go', Action: 'act', File: 'file', Change: 'change' } as const,
  HALL_SIGN = { home: 'grid', inbox: 'inbox', agents: 'people', time: 'clock', how: 'flow' } as const,
  GROUP: Record<string, string> = {
    Been: 'Where you were',
    View: 'Go to',
    Action: 'Do',
    Product: 'Products',
    Change: 'Changes',
    Promise: 'Requirements',
    File: 'Files',
  }
/** Sections people look for by name. */
const PLACES = [
  ['settings', 'Settings of this product', 'connections server secrets hosts github standing orders spending limit rename archive'],
  ['issues', 'Issues', 'incidents problems findings'],
  ['runs', 'Work done', 'agents runs cost history'],
] as const
interface Command {
  group: string
  sign?: ComponentProps<typeof Icon>['name']
  /** Which product it belongs to, said behind it. */ beside?: string | null
  label: string
  /** Found by these words too. */ also?: string
  state?: ClaimState
  /** The product it is, for its own colour. */ of?: string
  keys?: string
  /** What it does, said once more before it is done. */ sure?: string
  run: () => unknown
}

/** A name with the letters that were typed. */
function Lit({ name, at }: { name: string; at: number[] }): ReactNode {
  if (!at.length) return name
  const on = new Set(at),
    out: { text: string; lit: boolean }[] = []
  for (let i = 0; i < name.length; i++) {
    const lit = on.has(i),
      last = out.at(-1)
    if (last && last.lit === lit) last.text += name[i]
    else out.push({ text: name[i]!, lit })
  }
  return out.map((x, i) => (x.lit ? <mark key={i}>{x.text}</mark> : x.text))
}

export function Palette({ route, close, make, keys }: { route: Route; close: () => void; make: () => void; keys: () => void }) {
  const { state, view } = useStore()
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const { error, act } = useAction()
  const id = route.project
  const tree = useLoad<string[]>(id ? `/projects/${id}/tree` : null)
  const list = useRef<HTMLUListElement>(null)

  // Going somewhere else by any other way closes it.
  useEffect(() => {
    window.addEventListener('hashchange', close)
    return () => window.removeEventListener('hashchange', close)
  }, [close])
  const commands = useMemo<Command[]>(() => {
    const out: Command[] = been()
      .filter((b) => b.to !== location.hash)
      .slice(0, 5)
      .map((b) => ({ group: 'Been', label: b.label, beside: b.of, run: () => go(b.to) }))
    if (id) {
      VIEWS.filter((v) => (v !== 'design' || (view && designed(view))) && (v !== 'changes' || !!view?.changes.length)).forEach((v, i) =>
        out.push({ group: 'View', label: LABEL[v], sign: VIEW_SIGN[v], also: 'go to', keys: String(i + 1), run: () => go(href(id, v)) }),
      )
      if (view) {
        const act = (label: string, fn: () => Promise<unknown>, sure?: string) =>
          out.push({
            group: 'Action',
            label,
            ...(sure ? { sure } : {}),
            run: async () => {
              await fn()
              await refresh()
            },
          })
        act(view.project.paused ? 'Resume project' : 'Pause project', () =>
          api('PATCH', `/projects/${id}`, { paused: !view.project.paused }),
        )
        if (view.map.capabilities.length) act('Try every requirement again', () => post(`/projects/${id}/verify`))
        if (view.map.counts.proven + view.map.counts.stale > 0)
          act('Release the product', () => post(`/projects/${id}/release`), 'Press again to release a new version')
        if (view.map.capabilities.length) act('Open the code in your editor', () => post(`/projects/${id}/open-editor`))
        out.push({
          group: 'Action',
          label: 'Archive this product',
          sure: 'Press again to archive it. You find it under Products',
          run: async () => {
            await api('PATCH', `/projects/${id}`, { archived: true })
            go('#/')
          },
        })
      }
    }
    for (const h of [...HALLS, 'account'] as const)
      if (id || h !== route.hall)
        out.push({
          group: 'View',
          label: HALL[h],
          sign: h === 'account' ? 'gear' : HALL_SIGN[h],
          ...(h === 'account' ? {} : { keys: h === 'home' ? 'P' : h[0]!.toUpperCase() }),
          also:
            h === 'inbox'
              ? 'decisions questions waiting'
              : h === 'how'
                ? 'rules standards process settings policy'
                : h === 'agents'
                  ? 'who works'
                  : h === 'account'
                    ? 'api key anthropic claude cost billing plan usage settings'
                    : 'all home',
          run: () => go(hallHref(h)),
        })
    out.push({ group: 'Action', label: 'Make a new product', sign: 'plus', keys: 'N', run: make })
    out.push({ group: 'Action', label: 'Keyboard shortcuts', also: 'help keys', keys: '?', run: keys })
    for (const c of state?.projects ?? [])
      if (c.project.id !== id && !c.project.archived)
        out.push({ group: 'Product', label: c.project.name, of: c.project.id, run: () => go(href(c.project.id)) })
    if (id && view)
      for (const cap of view.map.capabilities)
        for (const c of cap.claims)
          out.push({
            group: 'Promise',
            label: called(c),
            also: c.title,
            state: c.state,
            run: () => go(href(id, 'promises', { claim: c.id })),
          })
    if (id && view) {
      for (const c of view.changes)
        out.push({
          group: 'Change',
          label: brief(c.title),
          also: String(c.data['request'] ?? ''),
          run: () => go(href(id, 'changes', { at: c.id })),
        })
      for (const [at, label, also] of PLACES) out.push({ group: 'View', label, also, run: () => go(href(id, 'operate', { at })) })
    }
    if (id) for (const f of tree.data ?? []) out.push({ group: 'File', label: f, run: () => go(href(id, 'code', { file: f })) })
    return out
  }, [id, view, state, tree.data])

  // By name first, then by what else it is known for. The groups stand in the order of their best find.
  const found = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return commands.filter((c) => !['Promise', 'File'].includes(c.group)).map((c) => ({ c, at: [] as number[] }))
    const hits = commands
      .filter((c) => c.group !== 'Been')
      .flatMap((c) => {
        const f = finds(query, c.label, `${c.group} ${c.group === 'Promise' ? 'requirement' : ''} ${c.also ?? ''}`)
        return f ? [{ c, at: f.at, score: f.score - (c.group === 'File' ? 12 : 0) }] : []
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 50)
    const order = [...new Set(hits.map((h) => h.c.group))]
    return order.flatMap((g) => hits.filter((h) => h.c.group === g))
  }, [commands, query])
  const sel = Math.min(at, Math.max(0, found.length - 1))
  const [asked, setAsked] = useState<string | null>(null)
  const run = async (c: Command | undefined) => {
    if (c?.sure && asked !== c.label) return setAsked(c.label)
    if (
      c &&
      (await act(async () => {
        await c.run()
      }))
    )
      close()
  }
  // Enter pressed before the files arrived takes effect when they do.
  const loading = !!id && !tree.data && !tree.error
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (waiting && !loading) {
      setWaiting(false)
      void run(found[sel]?.c)
    }
  }, [waiting, loading])
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  return (
    <Modal label="Command palette" className="palette" close={close}>
      <input
        autoFocus
        value={query}
        placeholder="Find anything"
        aria-label="Find a product, requirement, file or action"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={found.length ? `cmd-${sel}` : undefined}
        onChange={(e) => {
          setQuery(e.target.value)
          setAt(0)
          setWaiting(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setAt(Math.min(sel + 1, found.length - 1))
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            setAt(Math.max(sel - 1, 0))
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            if (found.length) void run(found[sel]?.c)
            else if (loading) setWaiting(true)
          }
        }}
      />
      <ActionError error={error} />
      <ul id="palette-list" role="listbox" ref={list}>
        {found.map(({ c, at }, i) => (
          <Fragment key={c.group + c.label + i}>
            {found[i - 1]?.c.group !== c.group && (
              <li role="presentation" className="palette-group">
                {GROUP[c.group]}
              </li>
            )}
            <li id={`cmd-${i}`} role="option" aria-selected={i === sel} onMouseMove={() => setAt(i)} onClick={() => void run(c)}>
              {c.state ? (
                <Mark state={c.state} />
              ) : c.of ? (
                <Small card={state!.projects.find((x) => x.project.id === c.of)!} />
              ) : (
                <Icon name={c.sign ?? SIGN[c.group as keyof typeof SIGN]} />
              )}
              <span>
                {asked === c.label && c.sure ? c.sure : <Lit name={c.label} at={at} />}
                {c.beside && <small>{c.beside}</small>}
              </span>
              {c.keys && <kbd>{c.keys}</kbd>}
            </li>
          </Fragment>
        ))}
      </ul>
      {!found.length && <p className="muted">{loading ? 'Loading files' : 'Nothing is called that. Try fewer letters.'}</p>}
      <footer>
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> choose
        </span>
        <span>
          <kbd>↵</kbd> open
        </span>
        <span>
          <kbd>?</kbd> all keys
        </span>
      </footer>
    </Modal>
  )
}
