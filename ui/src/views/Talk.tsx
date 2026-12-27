import { useEffect, useRef, useState } from 'react'
import type { ChangeReport, Said } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { ActionError, coded, useAction } from '../ui.tsx'
import { Trade } from '../marks.tsx'

/** The answer first, and how it was found out one press away. */
function Long({ text }: { text: string }) {
  const cut = /^[^]{60,300}?[.!?](?= )/.exec(text)?.[0].length ?? 240,
    [open, setOpen] = useState(false)
  return (
    <p>
      {coded(open ? text : text.slice(0, cut))}
      {!open && (
        <>
          {' '}
          <button className="link" onClick={() => setOpen(true)}>
            Read on
          </button>
        </>
      )}
    </p>
  )
}
/** What the owner asks about a change before deciding, and what somebody found who looked into it. */
export function Talk({
  project,
  r,
  reload,
  wish,
}: {
  project: string
  r: ChangeReport
  reload: () => void
  /** Asks for what came out of it. */ wish: (text: string) => Promise<void>
}) {
  const [text, setText] = useState(''),
    [asked, setAsked] = useState<string | null>(null),
    { busy, error, act } = useAction(),
    end = useRef<HTMLLIElement>(null),
    seen = useRef(r.talk.length),
    waits = r.answering || !!asked
  useEffect(() => {
    if (!r.answering) return
    const t = setTimeout(reload, 2500)
    return () => clearTimeout(t)
  }, [r])
  useEffect(() => {
    if (r.talk.length > seen.current) end.current?.scrollIntoView({ block: 'nearest' })
    seen.current = r.talk.length
  }, [r.talk.length])
  const send = () => {
    const t = text.trim()
    if (!t || busy || r.answering) return
    void act(async () => {
      await post(`/projects/${project}/changes/${r.id}/talk`, { text: t })
      setText('')
      reload()
    })
  }
  return (
    <section className="talk" aria-label="Ask about this change">
      <h3>Ask about it</h3>
      {r.talk.length > 0 && (
        <ol aria-live="polite">
          {r.talk.map((x: Said, i) => (
            <li key={x.at + x.by} ref={i === r.talk.length - 1 ? end : undefined} className={x.by}>
              {x.by === 'reviewer' && <Trade role="reviewer" />}
              {x.by === 'reviewer' && x.text.length > 260 ? <Long text={x.text} /> : <p>{coded(x.text)}</p>}
              {x.wish &&
                (asked === x.wish ? (
                  <span className="muted">Being changed</span>
                ) : (
                  <button
                    className="key"
                    disabled={busy || !!asked}
                    title={x.wish}
                    onClick={() =>
                      void act(async () => {
                        await wish(x.wish!)
                        setAsked(x.wish!)
                        await refresh()
                      })
                    }
                  >
                    Have this changed
                  </button>
                ))}
            </li>
          ))}
          {r.answering && (
            <li className="reviewer looking">
              <Trade role="reviewer" />
              <p>Looking into it</p>
            </li>
          )}
        </ol>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <textarea
          rows={1}
          value={text}
          disabled={waits}
          aria-label="Your question about this change"
          placeholder={r.talk.length ? 'Ask on' : 'What does it do when\u2026?'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <button className="key" disabled={!text.trim() || busy || waits}>
          Ask
        </button>
      </form>
      <ActionError error={error} />
    </section>
  )
}
