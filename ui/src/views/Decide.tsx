import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Ask, Rehearsal } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { plural } from '../format.ts'
import { useStore } from '../store.ts'
import { ActionError, Icon, coded, useAction, useLoad } from '../ui.tsx'

const OWN: Partial<Record<Ask['kind'], string>> = { question: 'Answer with this', rule: 'Use my words' }

const REWORK: Partial<Record<Ask['kind'], string>> = {
  failed: 'The builder starts again with your words and with what the test saw.',
  release: 'Say what. It is reworked and comes back to you.',
  blueprint: 'Say it in your words. The plan is redone and comes back to you.',
  design: 'Say it in your words. The design is redone and comes back to you.',
}

/** The answers to one decision: what each of them leads to, which one is recommended, and why. */
export function Answers({
  ask,
  settle,
  keys = false,
}: {
  ask: Ask
  settle: (choice: string | null, text: string) => Promise<unknown>
  /** Answers by number and with Enter. */ keys?: boolean
}) {
  const may = useStore().state?.me.may,
    [text, setText] = useState(''),
    [writing, setWriting] = useState(!ask.choices.length && !!ask.own),
    [mine, pick] = useState<string | null>(null),
    picked = ask.choices.some((c) => c.id === mine) ? mine : ask.recommended,
    { busy, error, act } = useAction(),
    field = useRef<HTMLTextAreaElement>(null)
  const choose = (choice: string | null) => void act(() => settle(choice, choice ? '' : text)),
    best = ask.choices.find((c) => c.id === ask.recommended),
    taken = writing ? undefined : ask.choices.find((c) => c.id === picked),
    take = (id: string) => {
      setWriting(false)
      pick(id)
    }
  useEffect(() => {
    if (writing) field.current?.focus()
  }, [writing])
  useEffect(() => {
    if (!keys) return
    const press = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || busy || document.querySelector('dialog[open]')) return
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
        if (e.key === 'Escape') {
          t.blur()
          if (ask.choices.length) setWriting(false)
        }
        return
      }
      const n = Number(e.key),
        c = ask.choices[n - 1]
      if (c) {
        e.preventDefault()
        take(c.id)
      } else if (n === ask.choices.length + 1 && ask.own) {
        e.preventDefault()
        setWriting(true)
      } else if (e.key === 'Enter' && taken && !t.closest('a, button:not(.answers button, .waiting button)')) {
        e.preventDefault()
        choose(taken.id)
      }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })
  const send = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim() && !busy) choose(null)
  }
  // What the advice already says is not said again below it.
  const left = (ask.doubts ?? []).filter((x) => x !== ask.because)
  if (!ask.choices.length && !ask.own) return null
  if (may === 'look' || may === 'ask') return <p className="because">Somebody who may decide answers this.</p>
  return (
    <>
      {ask.because && (
        <p className="because">
          {best && <strong>Recommended: {best.label.charAt(0).toLowerCase() + best.label.slice(1)}. </strong>}
          {coded(ask.because)}
        </p>
      )}
      {left.length > 0 && (
        <details className="doubts">
          <summary>
            <Icon name="warn" />
            {left.length === ask.doubts!.length && ask.doubt ? ask.doubt : plural(left.length, 'more doubt')}
          </summary>
          <ul>
            {left.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="answers">
        {ask.choices.map((c, i) => (
          <div key={c.id} className={`reply${c === taken ? ' taken' : ''}`}>
            <button aria-pressed={c === taken} disabled={busy} onClick={() => take(c.id)}>
              {keys && <kbd>{i + 1}</kbd>}
              <span>
                <b>{c.label}</b>
                {c.then && <small>{c.then}</small>}
              </span>
            </button>
            {c === taken && (
              <button className="primary confirm" disabled={busy} onClick={() => choose(c.id)}>
                {busy ? 'One moment' : <>Confirm{keys && <kbd aria-hidden="true">Enter</kbd>}</>}
              </button>
            )}
          </div>
        ))}
        {ask.own && !writing && (
          <button className="reply" aria-pressed="false" disabled={busy} onClick={() => setWriting(true)}>
            {keys && <kbd>{ask.choices.length + 1}</kbd>}
            <span>
              <b>{ask.own}</b>
              {REWORK[ask.kind] && <small>{REWORK[ask.kind]}</small>}
            </span>
          </button>
        )}
        {ask.own && writing && (
          <form className="own-words" onSubmit={send}>
            <label className="sr" htmlFor="own">
              {ask.own}
            </label>
            <textarea
              id="own"
              ref={field}
              rows={2}
              value={text}
              placeholder={ask.own}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) send(e)
              }}
            />
            <button className="primary" disabled={!text.trim() || busy}>
              {OWN[ask.kind] ?? 'Change this first'}
            </button>
          </form>
        )}
      </div>
      <ActionError error={error} />
    </>
  )
}

/** Use what waits before deciding about it: beside the live version, on a copy of the data. */
export function TryFirst({
  project,
  children,
}: {
  project: string
  /** What else can be done instead of deciding. */ children?: ReactNode
}) {
  const { data, reload } = useLoad<{ trial: Rehearsal | null; able: boolean }>(`/projects/${project}/trial`),
    { busy, error, act } = useAction(),
    t = data?.trial
  // It ends by itself, and the page says so at that moment.
  useEffect(() => {
    if (!t) return
    const w = setTimeout(reload, Math.max(1000, t.until - Date.now() + 1500))
    return () => clearTimeout(w)
  }, [t?.until])
  if (!data?.able) return children ? <div className="decision-foot">{children}</div> : null
  return (
    <>
      {t ? (
        <div className="try-first">
          <p>
            <strong>Running beside your product</strong> on a copy of your data. It ends at{' '}
            {new Date(t.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, and nothing you do in it is kept.
          </p>
          <div>
            <a className="button key" href={t.url} target="_blank" rel="noreferrer">
              <Icon name="open" />
              Open it
            </a>
            <button
              className="quiet"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await api('DELETE', `/projects/${project}/trial`)
                  reload()
                })
              }
            >
              End it
            </button>
            {children}
          </div>
        </div>
      ) : (
        <div className="decision-foot">
          <button
            className="key"
            disabled={busy}
            title="It runs beside your product, on a copy of your data. Nothing you do in it is kept."
            onClick={() =>
              void act(async () => {
                await post(`/projects/${project}/trial`)
                reload()
              })
            }
          >
            <Icon name="play" />
            {busy ? 'Starting it' : 'Try it on a copy first'}
          </button>
          {children}
        </div>
      )}
      <ActionError error={error} />
    </>
  )
}
