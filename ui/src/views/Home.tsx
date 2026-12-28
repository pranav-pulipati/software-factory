import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Autonomy, DesignView, Fitness, OverTime, Project, ProjectCard } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { useKept } from '../kept.ts'
import { Usually } from '../Expected.tsx'
import { refresh, useStore } from '../store.ts'
import { go, href } from '../router.ts'
import { useWide } from '../room.tsx'
import { STATE_WORD, called, when } from '../format.ts'
import { ActionError, Icon, Loading, Mark, Problem, useAction, useLoad } from '../ui.tsx'
import { proofWords } from '../Proof.tsx'
import { standing } from '../standing.tsx'
import { Top } from '../Top.tsx'
import { Picture, Printed } from '../pictures.tsx'
import { Caption, Exchange, Stage, useTries } from '../reel.tsx'
import { Way as Built } from './Anatomy.tsx'
import { Path } from './Path.tsx'
import { Waits } from '../asks.tsx'

/** What the product looks like; for one without a screen, something it said; before either, what it will promise. */
function Face({ card }: { card: ProjectCard }) {
  const { shot, sample, project, counts: n } = card,
    proven = n.proven > 0 && !n.refuted && !n.stale && !n.unproven
  if (shot)
    return (
      <div className="window still">
        <Picture project={project.id} name={shot} />
      </div>
    )
  if (sample)
    return (
      <div className="exchange">
        <Printed {...sample} />
      </div>
    )
  if (card.design) return <Prototype project={project.id} />
  return (
    <div className="exchange words">
      <small>{proven ? 'What it does' : 'What it will do'}</small>
      {card.promises.length ? (
        card.promises.map((x) => (
          <p key={x}>
            {proven && <Mark state="proven" label={false} />}
            <span>{x}</span>
          </p>
        ))
      ) : (
        <p>{project.idea}</p>
      )}
    </div>
  )
}
/** The prototype, looked at and not touched. */
function Prototype({ project }: { project: string }) {
  const { data } = useLoad<DesignView>(`/projects/${project}/design`)
  return (
    <div className="window still prototype">
      {data && <iframe title="Prototype" tabIndex={-1} sandbox="allow-scripts" src={data.url} />}
    </div>
  )
}
const place = ({ project: p, attention: [first] }: ProjectCard) =>
  first?.kind === 'approve-release'
    ? '#/inbox'
    : href(
        p.id,
        first?.kind === 'approve-design'
          ? 'design'
          : first && ['failed', 'incident', 'parked'].includes(first.kind)
            ? 'operate'
            : 'product',
      )

/** One product, large, while one promise after another is tried on it. */
function Showing({
  card,
  cards,
  past,
  leaving,
}: {
  card: ProjectCard
  cards: ProjectCard[]
  past?: OverTime['products'][number] | undefined
  leaving?: boolean
}) {
  const {
      project: p,
      attention: [first],
      tries,
    } = card,
    s = standing(card),
    { reel, data } = useTries(p.id, tries)
  const filmed = !!data && reel.steps.length > 0,
    said = filmed && !reel.steps.some((x) => x.frame),
    making = !card.liveUrl && s.tone === 'working' && card.counts.proven === 0
  return (
    <section className={`showing${leaving ? ' leaving' : ''}`} aria-label={p.name} inert={leaving}>
      <header className="whose-way">
        <h2>{p.name}</h2>
        <p className={`standing ${s.tone}`} data-tone={s.tone}>
          {s.word}
        </p>
        {card.doubt && <small className="but-said">{card.doubt}</small>}
        <a className="button primary" href={place(card)}>
          {first?.kind === 'approve-release' ? 'Decide' : first ? 'Take a look' : 'Open'}
        </a>
      </header>
      <Path card={card} past={past} />
      <div className="telling">
        <Waits cards={cards} room={4} />
        {!first && card.activity && !p.paused ? <p className="wants">{card.activity}</p> : null}
        {!making && filmed && !first && (
          <a className="tried" href={href(p.id, 'promises', { claim: data.claim.id })}>
            <Mark state={data.state} />
            <span>
              <small>A test, as it was recorded</small>
              {called(data.claim)}
              <small>
                {STATE_WORD[data.state]} {when(data.evidence[0]!.ts)}
              </small>
            </span>
          </a>
        )}
      </div>
      <a className="view-into" href={place(card)} tabIndex={-1} aria-hidden="true">
        {!filmed || (said && card.design) ? (
          <Face card={card} />
        ) : (
          <>
            {said ? (
              <>
                <Exchange reel={reel} plain />
                <Built project={p.id} claim={data.claim.id} />
              </>
            ) : (
              <Stage reel={reel} plain />
            )}
            <Caption reel={reel} />
          </>
        )}
      </a>
      {filmed && !(said && card.design) && (
        <button
          className="quiet icon-button replay"
          onClick={reel.toggle}
          aria-label={reel.playing ? 'Pause the recording' : 'Play the recording'}
          title={reel.playing ? 'Pause this recording' : 'Play this recording'}
        >
          <Icon name={reel.playing ? 'pause' : 'play'} />
        </button>
      )}
    </section>
  )
}

/** The product in small, as it would look from across the room. One without a screen is what it was asked and what it said. */
export function Small({ card }: { card: ProjectCard }) {
  const { shot, sample, project } = card
  return (
    <span className="small-face" aria-hidden="true">
      {shot ? (
        <Picture project={project.id} name={shot} />
      ) : (
        <pre>
          {sample && (
            <b>
              {sample.ask.slice(0, 60)}
              {'\n'}
            </b>
          )}
          {sample ? sample.answer.slice(0, 700) : (card.promises.length ? card.promises : [project.idea]).join('\n\n').slice(0, 700)}
        </pre>
      )}
    </span>
  )
}
function Tile({ card, at, look }: { card: ProjectCard; at: boolean; look: () => void }) {
  const s = standing(card),
    n = card.counts,
    open = n.stale + n.refuted + n.unproven,
    wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  return (
    <li>
      {/* Resting on a product brings it up; pressing goes in. */}
      <a
        className={`tile${at ? ' at' : ''}`}
        aria-label={`${card.project.name}, ${s.word}`}
        href={place(card)}
        onFocus={look}
        onMouseEnter={() => {
          wait.current = setTimeout(look, 140)
        }}
        onMouseLeave={() => clearTimeout(wait.current)}
      >
        <Small card={card} />
        <span className="tile-words">
          <strong>{card.project.name}</strong>
          <span className={`standing ${s.tone}`}>{s.word}</span>
          {open > 0 && n.proven > 0 && s.tone === 'quiet' && <small>{proofWords(n).split(', ')[1]}</small>}
        </span>
      </a>
    </li>
  )
}

/** What this computer still needs, with what to do about it. Nothing is shown when all is well. */
function Missing() {
  const { data, reload } = useLoad<Fitness[]>('/ready', 0),
    lacks = data?.filter((x) => !x.ok) ?? []
  return lacks.length ? (
    <section className="lacking" aria-label="This computer">
      <h2>{lacks.length === 1 ? 'One thing is missing on this computer' : `${lacks.length} things are missing on this computer`}</h2>
      <ul>
        {lacks.map((x) => (
          <li key={x.what}>
            <b>{x.what}</b>
            <span>{x.cure}</span>
          </li>
        ))}
      </ul>
      <button type="button" onClick={reload}>
        Look again
      </button>
    </section>
  ) : null
}
/** Where something new begins. */
function Make({ close }: { close?: () => void }) {
  const { offline } = useStore()
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [path, setPath] = useState('')
  const [idea, setIdea] = useKept('idea')
  const [autonomy, setAutonomy] = useState<Autonomy>('guided')
  const [research, setResearch] = useState(true)
  const { busy, error: failed, act } = useAction()

  const start = (e?: FormEvent) => {
    e?.preventDefault()
    if (!(mode === 'new' ? idea : path).trim() || busy) return
    void act(async () => {
      const p = await post<Project>(
        '/projects',
        mode === 'new' ? { idea: idea.trim(), autonomy, research } : { path: path.trim(), autonomy },
      )
      setIdea('')
      go(href(p.id))
      close?.()
    })
  }
  return (
    <form className="make" onSubmit={start}>
      {close && (
        <button type="button" className="key icon-button make-close" onClick={close} aria-label="Close" title="Close (Esc)">
          <Icon name="close" />
        </button>
      )}
      <h1>
        <label htmlFor={mode === 'new' ? 'idea' : 'path'}>
          {mode === 'new' ? 'What do you want to make?' : 'Which repository should it work on?'}
        </label>
      </h1>
      <div className="composer glass">
        {mode === 'existing' && (
          <input
            id="path"
            type="text"
            value={path}
            autoFocus
            spellCheck={false}
            onChange={(e) => setPath(e.target.value)}
            placeholder="~/Projects/my-app"
          />
        )}
        {mode === 'new' && (
          <textarea
            id="idea"
            rows={2}
            value={idea}
            autoFocus
            onChange={(e) => setIdea(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start()
            }}
            placeholder="A small app where my flatmates and I record shared expenses and see who owes what"
          />
        )}
        <div className="composer-bar">
          <fieldset className="segmented">
            <legend className="sr">Start from</legend>
            {(['new', 'existing'] as const).map((m) => (
              <label key={m}>
                <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
                <span>{m === 'new' ? 'New product' : 'Existing repository'}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="segmented">
            <legend className="sr">How much should it ask you?</legend>
            {(['guided', 'autonomous'] as const).map((a) => (
              <label key={a}>
                <input type="radio" name="autonomy" checked={autonomy === a} onChange={() => setAutonomy(a)} />
                <span>{a === 'guided' ? 'Guided' : 'Autonomous'}</span>
              </label>
            ))}
          </fieldset>
          {mode === 'new' && (
            <label className="toggle">
              <input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} />
              <span>Research first</span>
            </label>
          )}
          <button className="primary" disabled={!(mode === 'new' ? idea : path).trim() || busy || offline}>
            {busy ? 'Starting' : mode === 'new' ? 'Start project' : 'Add repository'}
          </button>
        </div>
      </div>
      <p className="hint">
        {mode === 'existing'
          ? 'It learns what your code does today and proves it, then delivers each change as a branch. Your checkout is never touched.'
          : autonomy === 'guided'
            ? 'It asks you at key points and waits for your approval.'
            : 'It decides and keeps going. You can pause or change anything at any time.'}
        {mode === 'new' && (
          <>
            {' '}
            <Usually of="first" />
          </>
        )}
      </p>
      {!close && <Path />}
      <Missing />
      <ActionError error={failed} />
    </form>
  )
}

/** What this is, in one sentence, and the place to begin. How much it asks is chosen in the next step, before anything is spent. */
function Say({ make }: { make: () => void }) {
  const [idea, setIdea] = useKept('idea')
  return (
    <header className="first-word">
      <h1>Say what you want. Ptah plans, builds, tests and runs it.</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          make()
        }}
      >
        <input
          type="text"
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          aria-label="Something new to make"
          placeholder="An app where my flatmates and I share expenses"
        />
        <button className="primary">Make it</button>
      </form>
    </header>
  )
}

/** Asked for from anywhere. */
export function MakeNew({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.querySelector<HTMLElement>('#idea')?.focus()
  }, [])
  // Going to another page, by a key or the way back, leaves it.
  useEffect(() => {
    window.addEventListener('hashchange', close)
    return () => window.removeEventListener('hashchange', close)
  }, [close])
  return (
    <dialog
      ref={dialog}
      className="making-new"
      aria-label="Make something new"
      onClose={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <Make close={close} />
    </dialog>
  )
}

export function Home({
  find,
  near,
  chosen,
  choose,
  make,
}: {
  find: () => void
  near: (project: string | null) => void
  chosen: string | null
  choose: (id: string) => void
  make: () => void
}) {
  const { state, error, offline } = useStore(),
    { error: failed, act } = useAction()
  const { data: time } = useLoad<OverTime>('/time', state)
  const wide = useWide(),
    [showArchived, setShowArchived] = useState(false)
  // What needs the owner comes first, then what is being worked on, then the rest, newest first.
  const rank = (c: ProjectCard) => (c.attention.length ? 0 : c.project.paused ? 3 : c.activity ? 1 : 2)
  const projects = (state?.projects.filter((c) => !c.project.archived) ?? []).sort(
    (a, b) => rank(a) - rank(b) || b.project.created - a.project.created,
  )
  const archived = state?.projects.filter((c) => c.project.archived) ?? []
  const card = projects.find((c) => c.project.id === chosen) ?? projects[0]
  // The product you leave stays a moment, so that one gives way to the other and the stage is never empty.
  const [gone, setGone] = useState<string | null>(null),
    was = useRef<string | null>(null),
    at = card?.project.id ?? null
  useEffect(() => {
    near(at)
    setGone(was.current)
    was.current = at
    const t = setTimeout(() => setGone(null), 420)
    return () => clearTimeout(t)
  }, [at])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) ||
        document.querySelector('dialog[open]') ||
        !projects.length
      )
        return
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (!step) return
      e.preventDefault()
      const to = projects[(projects.indexOf(card!) + step + projects.length) % projects.length]!
      choose(to.project.id)
      document.querySelectorAll<HTMLElement>('.tile')[projects.indexOf(to)]?.focus()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <main id="main" tabIndex={-1} className={`home${projects.length ? '' : ' first'}`}>
      <Top at="home" find={find}>
        {!wide && projects.length > 0 && (
          <button className="key new" onClick={make} title="Make something new (N)" aria-label="Make something new">
            <Icon name="plus" />
            <span className="wide-only">Make something new</span>
          </button>
        )}
      </Top>
      {!state && error && <Problem error={error} retry={() => void refresh()} />}
      {!state && !error && !offline && <Loading label="Loading projects" />}
      {state && !projects.length && <Make />}
      {card && <Say make={make} />}
      {!wide && projects.length > 0 && (
        <nav aria-label="Your products" className="shelf">
          <ul>
            {projects.map((c) => (
              <Tile key={c.project.id} card={c} at={c === card} look={() => choose(c.project.id)} />
            ))}
          </ul>
        </nav>
      )}
      {card && (
        <div className="showings">
          {gone &&
            gone !== card.project.id &&
            projects.filter((c) => c.project.id === gone).map((c) => <Showing key={c.project.id} card={c} cards={projects} leaving />)}
          <Showing key={card.project.id} card={card} cards={projects} past={time?.products.find((x) => x.id === card.project.id)} />
        </div>
      )}
      {archived.length > 0 && (
        <div className="put-away">
          <button className="quiet" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Hide' : 'Show'} archived projects ({archived.length})
          </button>
          {showArchived && (
            <ul className="archived">
              {archived.map((c) => (
                <li key={c.project.id}>
                  <h3>
                    <a href={href(c.project.id)}>{c.project.name}</a>
                  </h3>
                  <button
                    onClick={() =>
                      void act(async () => {
                        await api('PATCH', `/projects/${c.project.id}`, { archived: false })
                        await refresh()
                      })
                    }
                  >
                    Restore project
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ActionError error={failed} />
        </div>
      )}
    </main>
  )
}
