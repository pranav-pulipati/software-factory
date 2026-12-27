import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Goes, Harm, Policy, Practice, Role, Rule, Station, StationDetail } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh } from '../store.ts'
import { Trade } from '../marks.tsx'
import { modelName, money, plural, when } from '../format.ts'
import { ActionError, Confirm, Icon, Loading, Problem, useAction, useLoad } from '../ui.tsx'
import { Top } from '../Top.tsx'
import { Draft, OwnEditor, Wish, useDraft } from './Line.tsx'
import { Board } from './Board.tsx'

const STATION: Record<Station['id'], { name: string; does: string; pass: string; by?: Role; one: string; many: string }> = {
  understand: {
    name: 'Understand',
    does: 'Asks what is undecided',
    pass: 'No question is left',
    by: 'interviewer',
    one: 'conversation',
    many: 'conversations',
  },
  promise: {
    name: 'Require',
    does: 'Writes what will be true',
    pass: 'Each line can be tried',
    by: 'architect',
    one: 'plan',
    many: 'plans',
  },
  design: {
    name: 'Design',
    does: 'Draws it, strangers try it',
    pass: 'They find their way',
    by: 'designer',
    one: 'session',
    many: 'sessions',
  },
  build: {
    name: 'Build',
    does: 'One engineer answers for all of it',
    pass: 'It builds, and its own tests pass',
    by: 'builder',
    one: 'session',
    many: 'sessions',
  },
  try: {
    name: 'Test',
    does: 'Uses it without seeing the code',
    pass: 'Every requirement is met',
    by: 'qa',
    one: 'session',
    many: 'sessions',
  },
  review: {
    name: 'Review',
    does: 'Looks for what tests cannot see',
    pass: 'Nothing serious was found',
    by: 'reviewer',
    one: 'review',
    many: 'reviews',
  },
  release: { name: 'Release', does: 'Goes live, with a way back', pass: 'It starts and answers', one: 'release', many: 'releases' },
  watch: { name: 'Monitor', does: 'Tests all of it again', pass: 'Everything is still met', one: 'round', many: 'rounds' },
}
/** Where the owner can stand on the way, and what for. */
const GATE: Partial<Record<Station['id'], { on: 'questions' | 'plan' | 'design'; label: string }>> = {
  understand: { on: 'questions', label: 'Ask me first' },
  promise: { on: 'plan', label: 'Show me first' },
  design: { on: 'design', label: 'Show me first' },
}
const HARM: [Harm, string, string][] = [
  ['access', 'Sign-in and rights', 'Who gets in, and what they may see'],
  ['stored', 'Stored data', 'What is kept, and in which shape'],
  ['outside', 'What comes in', 'Anything a stranger could send'],
  ['relied', 'What others rely on', 'Addresses and formats that other programs use'],
  ['behaviour', 'How it behaves', 'What it calculates and decides'],
  ['looks', 'How it looks', 'Colours, spacing, pictures'],
]
const GOES: [Goes, string][] = [
  ['always', 'Goes out'],
  ['proven', 'If all of it was tried'],
  ['ask', 'Ask me'],
]
const EXAMPLE: Partial<Record<Station['id'], string>> = {
  understand: 'Always ask who pays for it.',
  promise: 'Every product has to work without a network.',
  design: 'Large type. Nothing smaller than 16 pixels.',
  build: 'Prefer the standard library over a package.',
  try: 'Try every amount of money with odd cents.',
  review: 'Look twice at everything that deletes something.',
  watch: 'Write lessons only about mistakes that happened twice.',
}
const took = (s: number) => (s < 60 ? `${s}\u00a0s` : `${Math.round(s / 60)}\u00a0min`)

/** One step opened: who does it, in which words, what the owner adds, and what happened under each wording. */
function Step({ id, changed, close }: { id: Station['id']; changed: () => void; close: () => void }) {
  const { data, error, reload } = useLoad<StationDetail>(`/practice/${id}`),
    [now, setNow] = useState<StationDetail | null>(null),
    [text, setText] = useState<string | null>(null),
    { busy, error: failed, act } = useAction()
  const d = now ?? data,
    w = STATION[id]
  if (!d)
    return (
      <section id="step" className="step">
        {error ? <Problem error={error} retry={reload} /> : <Loading label="Opening the step" />}
      </section>
    )
  const last = d.wordings.at(-1)!,
    draft = text ?? last.text,
    save = (t: string) =>
      void act(async () => {
        setNow(await api<StationDetail>('PUT', `/practice/${id}`, { text: t }))
        setText(null)
        changed()
      })
  return (
    <section id="step" className="step" aria-label={w.name}>
      <button className="quiet icon-button shut" aria-label="Close this step" onClick={close}>
        <Icon name="close" />
      </button>
      <div>
        <h2>{w.name}</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save(draft)
          }}
        >
          <label htmlFor="words">What should be done differently here, in all your products?</label>
          <textarea
            id="words"
            rows={4}
            maxLength={4000}
            value={draft}
            placeholder={EXAMPLE[id]}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row">
            <button className="primary" disabled={busy || draft.trim() === last.text}>
              Save as version {d.wordings.length + 1}
            </button>
            {text !== null && draft !== last.text && (
              <button type="button" className="quiet" onClick={() => setText(null)}>
                Discard
              </button>
            )}
          </div>
          <p className="muted">
            It is added to the instructions from the next piece of work on. It never loosens a requirement or how it is tested.
          </p>
          <ActionError error={failed} />
        </form>
      </div>
      <div>
        <h3>Versions</h3>
        <ol className="wordings">
          {d.wordings
            .map((v, i) => ({ v, n: i + 1 }))
            .reverse()
            .map(({ v, n }) => (
              <li key={n}>
                <b>{n}</b>
                <div>
                  <p>{v.text || (n === 1 ? 'As the factory does it' : 'Your words were taken away')}</p>
                  <small>
                    {v.until === null ? 'Holds now' : `Until ${when(v.until)}`}
                    {v.times > 0
                      ? `. ${plural(v.times, w.one, w.many)} of about ${took(v.seconds)}, ${money(v.costUsd / v.times)} each`
                      : '. No work yet'}
                    {id === 'build' &&
                      v.times > 0 &&
                      `, sent back ${v.back === 0 ? 'never' : v.back === 1 ? 'once' : plural(v.back, 'time')}`}
                  </small>
                </div>
                {v !== last && v.text !== last.text && (
                  <button className="quiet" disabled={busy} onClick={() => save(v.text)}>
                    Use again
                  </button>
                )}
              </li>
            ))}
        </ol>
        <h3>Who does it</h3>
        <ul className="hands">
          {d.roles.map((r) => (
            <li key={r.role}>
              <details>
                <summary>
                  <b>
                    <Trade role={r.role} />
                  </b>
                  <span>{range(r.fits)}</span>
                </summary>
                <Fits r={r} />
                <pre tabIndex={0}>{r.says}</pre>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Standard({ r, take }: { r: Rule; take: (p: Promise<Practice>) => void }) {
  return (
    <li>
      <p>{r.text}</p>
      <small>
        {r.by === 'owner' ? 'Yours' : r.from ? `Learned from ${r.from}` : 'Learned'}
        {r.caught ? (
          <>
            . Stopped {plural(r.caught, 'mistake')}
            {r.last && (
              <>
                , last “{r.last.what}” in {r.last.project}
              </>
            )}
          </>
        ) : (
          '. Has not stopped anything yet'
        )}
      </small>
      <Confirm className="quiet" confirm="Remove it?" onConfirm={() => take(api<Practice>('DELETE', `/rules/${encodeURIComponent(r.id)}`))}>
        Remove
      </Confirm>
    </li>
  )
}

const p0 = (now: Practice | null, data: Practice | null | undefined) => now ?? data ?? null
/** How products are made here, as a way with real numbers beside it. The owner decides on it where they want to stand. */
export function How({ find, near }: { find: () => void; near: (project: string | null) => void }) {
  const { data, error, reload } = useLoad<Practice>('/practice'),
    [now, setNow] = useState<Practice | null>(null),
    { busy, error: failed, act } = useAction(),
    [text, setText] = useState(''),
    [step, setStep] = useState<Station['id'] | 'touches' | null>(null),
    line = useDraft(p0(now, data), (x) => {
      setNow(x)
      void refresh()
    })
  const all = now ? { ...now, stations: data?.stations ?? now.stations } : data,
    p = all && line.policy ? { ...all, policy: line.policy } : all,
    editing = !!line.now || !!step
  useEffect(() => near(null), [])
  const take = (x: Promise<Practice>) =>
    act(async () => {
      setNow(await x)
      await refresh()
    })
  const set = (x: Partial<Policy>) => {
    if (!p) return
    if (line.policy) return line.setPolicy({ ...line.policy, ...x })
    const policy = { ...p.policy, ...x }
    setNow({ ...p, policy })
    void take(api<Practice>('PUT', '/policy', policy))
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim() && !busy)
      void take(post<Practice>('/rules', { text: text.trim() })).then((ok) => {
        if (ok) setText('')
      })
  }
  return (
    <main
      id="main"
      tabIndex={-1}
      className="how"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && editing && !e.defaultPrevented) {
          setStep(null)
          line.open(null)
        }
      }}
    >
      <Top at="how" find={find} />
      {error && !p && <Problem error={error} retry={reload} />}
      {!p && !error && <Loading label="Loading how we work" />}
      {p && (
        <>
          <div className="how-head">
            <h1>How we work</h1>
            <p>Everything goes this way. Press a step to see or change it.</p>
          </div>
          <div className="workshop">
            <Board
              p={p}
              steps={line.steps}
              names={STATION}
              gates={GATE}
              at={line.at ?? step}
              mark={line.mark}
              set={set}
              busy={busy}
              add={
                line.steps.length < 6
                  ? (at) => {
                      setStep(null)
                      line.add(at)
                    }
                  : null
              }
              open={(id) => {
                const mine = line.steps.some((x) => x.id === id)
                setStep(mine ? null : (id as Station['id'] | 'touches' | null))
                line.open(mine ? id : null)
              }}
            />
            <aside id="inspect" className="inspect glass" aria-label="Change the way">
              {line.now ? (
                <OwnEditor key={line.now.id} line={line} s={line.now} harms={HARM} looked={p.looked[line.now.id]} />
              ) : step === 'touches' ? (
                <section className="step" aria-label="What may go out without you">
                  <button className="quiet icon-button shut" aria-label="Close this step" onClick={() => setStep(null)}>
                    <Icon name="close" />
                  </button>
                  <div>
                    <h2>What may go out without you</h2>
                    <p className="muted">
                      Nothing is released unless every requirement is met. Beyond that, you decide by what a change touches.
                    </p>
                    <ul className="goes">
                      {HARM.map(([h, name, what]) => (
                        <li key={h}>
                          <div>
                            <strong>{name}</strong>
                            <small>{what}</small>
                          </div>
                          <fieldset className="segmented">
                            <legend className="sr">{name}</legend>
                            {GOES.map(([g, label]) => (
                              <label key={g}>
                                <input
                                  type="radio"
                                  name={`goes-${h}`}
                                  checked={(p.policy.release[h] ?? 'always') === g}
                                  disabled={busy}
                                  onChange={() => set({ release: { ...p.policy.release, [h]: g } })}
                                />
                                <span>{label}</span>
                              </label>
                            ))}
                          </fieldset>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              ) : step ? (
                <Step key={step} id={step} changed={reload} close={() => setStep(null)} />
              ) : (
                <>
                  <Wish line={line} />
                  {!line.list.length && (
                    <section className="your-rules" aria-labelledby="rules-title">
                      <h2 id="rules-title">Your standards</h2>
                      <p>
                        Every builder is told. Work that breaks one is sent back before you see it.{' '}
                        {p.proposals > 0 && (
                          <a href="#/inbox">{p.proposals === 1 ? 'A new one waits' : `${p.proposals} new ones wait`} for your yes</a>
                        )}
                      </p>
                      <form className="new-rule" onSubmit={add}>
                        <label className="sr" htmlFor="rule">
                          A rule for all products
                        </label>
                        <input
                          id="rule"
                          value={text}
                          maxLength={1000}
                          onChange={(e) => setText(e.target.value)}
                          placeholder="Every list says what to do when it is empty"
                        />
                        <button className="key icon-button" disabled={!text.trim() || busy} aria-label="Add this rule">
                          <Icon name="plus" />
                        </button>
                      </form>
                      {p.rules.length > 0 && (
                        <ul className="standards">
                          {p.rules.map((r) => (
                            <Standard key={r.id} r={r} take={(x) => void take(x)} />
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                </>
              )}
              <Draft line={line} ways={p.ways} brief={!!line.now || !!step} />
            </aside>
          </div>
          <ActionError error={failed} />
        </>
      )}
    </main>
  )
}

type Hand = StationDetail['roles'][number]
const SIZE = { light: 'Small work', usual: 'Ordinary work', heavy: 'Large work' } as const
const range = (fits: Hand['fits']) => {
  const all = [...new Set(fits.map((f) => modelName(f.model)))]
  return all.length === 1 ? all[0] : `${[...new Set(all.map((x) => x.split(',')[0]))].join(' or ')}, fitted to the task`
}
/** Which model works on what, how hard it thinks, and how that went. */
function Fits({ r }: { r: Hand }) {
  if (r.why === 'You chose it') return <p className="muted">You chose it.</p>
  if (new Set(r.fits.map((f) => f.model)).size === 1)
    return <p className="muted">For work of any size. A second try at the same work gets more thought.</p>
  return (
    <>
      <dl className="fitted">
        {r.fits.map((f) => (
          <div key={f.weight}>
            <dt>{SIZE[f.weight]}</dt>
            <dd>{modelName(f.model)}</dd>
            <dd className="muted">{f.tried > 0 && `Right the first time in ${f.held} of ${f.tried}`}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">Work that could do harm never begins with the least. Work that is sent back gets more thought.</p>
    </>
  )
}
