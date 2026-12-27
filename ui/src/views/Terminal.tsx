import { useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal as Xterm } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { api, post, readChunks, request } from '../api.ts'

export default function Terminal({ project }: { project: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<string | null>('Starting a shell in the sandbox')
  const [attempt, setAttempt] = useState(0)
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    const css = getComputedStyle(document.documentElement)
    const v = (n: string) => css.getPropertyValue(n).trim()
    const term = new Xterm({
      fontFamily: v('--mono'),
      fontSize: 13,
      cursorBlink: false,
      theme: { background: v('--panel'), foreground: v('--ink'), cursor: v('--ink'), selectionBackground: v('--select') },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(box.current!)
    fit.fit()
    const abort = new AbortController()
    let id = ''
    let queue = Promise.resolve()
    // Keystrokes are sent one at a time so they arrive in the order typed.
    const typed = term.onData((data) => {
      if (id)
        queue = queue
          .then(() => post(`/terminals/${id}/input`, { data }))
          .then(
            () => {},
            (e: Error) => setStatus(e.message),
          )
    })
    // Follow the drawer and the window; the shell is told once the size settles.
    let timer = 0
    const observer = new ResizeObserver(() => fit.fit())
    observer.observe(box.current!)
    const resized = term.onResize(({ cols, rows }) => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (id) void post(`/terminals/${id}/resize`, { cols, rows }).catch(() => {})
      }, 150)
    })
    const run = async () => {
      const made = await post<{ id: string; url: string | null }>(`/projects/${project}/terminals`, { cols: term.cols, rows: term.rows })
      if (abort.signal.aborted) return void api('DELETE', `/terminals/${made.id}`).catch(() => {})
      id = made.id
      setUrl(made.url)
      // The drawer may have changed size while the shell was starting.
      void post(`/terminals/${id}/resize`, { cols: term.cols, rows: term.rows }).catch(() => {})
      setStatus(null)
      term.focus()
      await readChunks(await request('GET', `/terminals/${id}/output`, undefined, abort.signal), (c) => term.write(c))
      setUrl(null)
      setStatus('The shell ended.')
    }
    run().catch((e: Error) => {
      if (!abort.signal.aborted) setStatus(e.message)
    })
    return () => {
      abort.abort()
      typed.dispose()
      resized.dispose()
      observer.disconnect()
      clearTimeout(timer)
      term.dispose()
      if (id) void api('DELETE', `/terminals/${id}`).catch(() => {})
    }
  }, [project, attempt])

  return (
    <div className="terminal">
      {status && (
        <div className="terminal-status" role="status">
          <span>{status}</span>
          {status !== 'Starting a shell in the sandbox' && (
            <button
              onClick={() => {
                setStatus('Starting a shell in the sandbox')
                setAttempt(attempt + 1)
              }}
            >
              Open a new shell
            </button>
          )}
        </div>
      )}
      {!status && url && (
        <p className="terminal-note">
          Package registries are reachable. A server you start on <code>$PORT</code> opens at{' '}
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
          .
        </p>
      )}
      <div className="terminal-screen" ref={box} />
    </div>
  )
}
