import { useRef, useState } from 'react'
import type { Harm, OwnStep, Policy, Practice, Way, WayDraft } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { plural, when } from '../format.ts'
import { ActionError, Icon, useAction } from '../ui.tsx'

const PLACE: Record<OwnStep['at'], { name: string; says: string }> = {
  plan: { name: 'On the plan', says: 'Reads what is planned before anything is built.' },
  work: { name: 'While it is reviewed', says: 'Looks at each piece of work before it joins the product.' },
  release: { name: 'Last before release', says: 'Looks at the finished version when everything else is done.' },
}
export const TOUCH: Partial<Record<Harm, string>> = {
  access: 'sign-in and rights',
  stored: 'stored data',
  outside: 'what comes in',
  relied: 'what others rely on',
  behaviour: 'how it behaves',
  looks: 'how it looks',
}
const IDEAS: Pick<OwnStep, 'name' | 'text' | 'when' | 'over' | 'stops'>[] = [
  {
    name: 'Privacy',
    text: 'Is anything about a person kept, shown or written to a log that the product does not need? Say what, where, and how to do without it.',
    when: ['stored', 'outside'],
    over: 0,
    stops: true,
  },
  {
    name: 'Plain words',
    text: 'Read every text people see. Would somebody who does not know software understand it at once, and know what to do next?',
    when: ['looks', 'behaviour'],
    over: 0,
    stops: false,
  },
  {
    name: 'Works by keyboard',
    text: 'Can everything new be reached and used with the keyboard alone, in an order that makes sense, with a focus that can be seen?',
    when: ['looks'],
    over: 0,
    stops: true,
  },
]
const same = (a: OwnStep, b: OwnStep) =>
  JSON.stringify([a.name, a.text, a.at, a.when, a.over ?? 0, a.stops]) ===
  JSON.stringify([b.name, b.text, b.at, b.when, b.over ?? 0, b.stops])
export const listed = (x: string[]) => x.join(', ').replace(/, ([^,]*)$/, ' and $1')
const touches = (s: OwnStep) =>
  s.at === 'plan'
    ? 'For every plan'
    : `${s.when.length ? `For ${listed(s.when.map((h) => TOUCH[h]!))}` : s.over ? 'For changes' : 'For everything'}${s.over ? `${s.when.length ? ',' : ''} of more than ${plural(s.over, 'line')}` : ''}`
/** The same in as few words as fit on a line of the drawing. */
export const onlyFor = (s: OwnStep) =>
  `Only ${[s.when.length ? listed(s.when.map((h) => TOUCH[h]!)) : '', s.over ? `over ${plural(s.over, 'line')}` : ''].filter(Boolean).join(', ')}`
const WHERE: Record<OwnStep['at'], [string, string]> = {
  plan: ['before anything is built', 'to the plan'],
  work: ['beside the code review', 'beside the code review'],
  release: ['before every release', 'to right before the release'],
}
const ASK = { questions: 'the questions', plan: 'the plan', design: 'the design' } as const
const GO: Record<string, string> = {
  always: 'go out without you',
  proven: 'go out without you when all of it was tried',
  ask: 'wait for your yes',
}
/** What another way of being asked would mean, one sentence each. */
export function asked(from: Policy, to: Policy): string[] {
  return [
    ...(['questions', 'plan', 'design'] as const).flatMap((k) =>
      from[k] === to[k] ? [] : [`${to[k] ? 'Show you' : 'No longer show you'} ${ASK[k]} first.`],
    ),
    ...(Object.keys(TOUCH) as Harm[]).flatMap((h) => {
      const a = from.release[h] ?? 'always',
        b = to.release[h] ?? 'always'
      return a === b ? [] : [`Changes to ${TOUCH[h]} ${GO[b]}.`]
    }),
  ]
}

/** What changed between two ways, one sentence each. */
export function changed(from: OwnStep[], to: OwnStep[]): string[] {
  const out: string[] = []
  for (const s of to) {
    const old = from.find((x) => x.id === s.id)
    if (!old) {
      out.push(
        `Add \u201c${s.name}\u201d ${WHERE[s.at][0]}. ${touches(s)}. ${s.stops ? 'What it finds sends the work back.' : 'It only takes notes.'}`,
      )
      continue
    }
    if (same(old, s)) continue
    const what = [
      old.name !== s.name && `call it \u201c${s.name}\u201d`,
      old.at !== s.at && `move it ${WHERE[s.at][1]}`,
      old.text !== s.text && 'look for something else',
      (String(old.when) !== String(s.when) || (old.over ?? 0) !== s.over) && touches(s).replace('For', 'use it for'),
      old.stops !== s.stops && (s.stops ? 'let it send work back' : 'let it only take notes'),
    ].filter(Boolean)
    out.push(`Change \u201c${old.name}\u201d: ${what.join(', ')}.`)
  }
  for (const s of from) if (!to.some((x) => x.id === s.id)) out.push(`Take out \u201c${s.name}\u201d.`)
  const kept = (a: OwnStep[], b: OwnStep[]) =>
    a
      .filter((x) => b.some((y) => y.id === x.id && y.at === x.at))
      .map((x) => x.id)
      .join()
  if (!out.length && kept(from, to) !== kept(to, from)) out.push('Put them in another order.')
  return out
}
/** The owner's steps while they are being changed. Nothing holds before it is applied. */
export function useDraft(p: Practice | null, took: (p: Practice) => void) {
  const held = p?.ways.at(-1)?.steps ?? [],
    [draft, put] = useState<OwnStep[] | null>(null),
    [past, setPast] = useState<{ draft: OwnStep[] | null; policy: Policy | null }[]>([]),
    [at, open] = useState<string | null>(null),
    [policy, setPolicy] = useState<Policy | null>(null),
    [said, setSaid] = useState(''),
    steps = (draft ?? held).map((s) => ({ ...s, over: s.over ?? 0 })),
    { busy, error, act } = useAction()
  const setDraft = (d: OwnStep[] | null) => {
    setPast((x) => (d ? [...x, { draft, policy }].slice(-60) : []))
    put(d)
  }
  const list = [...(draft ? changed(held, draft) : []), ...(policy && p ? asked(p.policy, policy) : [])],
    bad = steps.find((s) => !s.name.trim() || !s.text.trim())
  return {
    held,
    steps,
    at,
    open,
    list,
    policy,
    setPolicy,
    said,
    bad,
    busy,
    error,
    now: steps.find((s) => s.id === at) ?? null,
    mark: (s: OwnStep) => {
      const old = held.find((x) => x.id === s.id)
      return !old ? 'New' : same(old, s) ? '' : 'Changed'
    },
    add: (place: OwnStep['at']) => {
      const id = Math.random().toString(36).slice(2, 12).padEnd(10, '0')
      setDraft([...steps, { id, name: '', text: '', at: place, when: [], over: 0, stops: true }])
      open(id)
    },
    put: (s: OwnStep) => setDraft(steps.map((x) => (x.id === s.id ? s : x))),
    drop: (id: string) => {
      setDraft(steps.filter((x) => x.id !== id))
      open(null)
    },
    move: (id: string, by: number) => {
      const mine = steps.find((x) => x.id === id)!,
        row = steps.filter((x) => x.at === mine.at),
        other = row[row.indexOf(mine) + by]
      if (other) setDraft(steps.map((x) => (x === mine ? other : x === other ? mine : x)))
    },
    use: (s: OwnStep[]) => {
      setDraft(s)
      open(null)
    },
    discard: () => {
      setDraft(null)
      setPolicy(null)
      setSaid('')
      open(null)
    },
    undo: past.length
      ? () => {
          const w = past.at(-1)!
          setPast(past.slice(0, -1))
          put(w.draft)
          setPolicy(w.policy)
          setSaid('')
        }
      : null,
    /** A wish in plain words becomes a draft like any other. */
    wish: (text: string) =>
      act(async () => {
        const d = await post<WayDraft>('/way/draft', {
          text,
          steps: steps.filter((s) => s.name.trim() && s.text.trim()),
          policy: policy ?? p!.policy,
        })
        setDraft(d.steps)
        setPolicy(d.policy)
        setSaid(d.said)
        open(null)
      }),
    apply: () =>
      act(async () => {
        took(await api<Practice>('PUT', '/way', { steps, ...(policy ? { policy } : {}) }))
        setDraft(null)
        setPolicy(null)
        setSaid('')
        open(null)
      }),
  }
}
type Line = ReturnType<typeof useDraft>

/** The way, changed by saying what should be different. */
export function Wish({ line }: { line: Line }) {
  const [text, setText] = useState(''),
    send = () => {
      if (text.trim() && !line.busy)
        void line.wish(text.trim()).then((ok) => {
          if (ok) setText('')
        })
    }
  return (
    <form
      className="change-way"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <label htmlFor="wish">What should be different?</label>
      <textarea
        id="wish"
        rows={3}
        value={text}
        maxLength={2000}
        disabled={line.busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
        placeholder="Ask me before anything that touches sign-in goes out"
      />
      <button className="key" disabled={!text.trim() || line.busy}>
        {line.busy && text ? 'Drafting' : 'Draft it'}
      </button>
      {!line.list.length && line.said && <p role="status">{line.said}</p>}
      {!line.list.length && <ActionError error={line.error} />}
    </form>
  )
}
/** What is about to change in the way everything goes, said before it holds; and the ways it went before. */
export function Draft({
  line,
  ways,
  brief,
}: {
  line: Line
  ways: Way[]
  /** While a step is open only what can be done with the changes. */ brief: boolean
}) {
  const [older, setOlder] = useState(false)
  if (!line.list.length)
    return ways.length > 0 && !brief ? (
      <div className="way-foot">
        <p className="muted">
          Version {ways.length + 1} of the way, since {when(ways.at(-1)!.at)}.{' '}
          <button className="link" aria-expanded={older} onClick={() => setOlder(!older)}>
            Earlier ones
          </button>
        </p>
        {older && (
          <ol className="ways-before">
            {[{ at: 0, steps: [] }, ...ways]
              .slice(0, -1)
              .map((w, i) => ({ w, n: i + 1 }))
              .reverse()
              .map(({ w, n }) => (
                <li key={n}>
                  <b>{n}</b>
                  <span>{w.steps.length ? w.steps.map((s) => s.name).join(', ') : 'Without steps of yours'}</span>
                  <button
                    className="quiet"
                    onClick={() => {
                      line.use(w.steps)
                      setOlder(false)
                    }}
                  >
                    Go back to it
                  </button>
                </li>
              ))}
          </ol>
        )}
      </div>
    ) : null
  return (
    <section className="draft" aria-label="Changes to the way">
      <div className="draft-bar">
        <p role="status">
          <strong>{plural(line.list.length, 'change')}</strong> not applied yet
          {line.bad && (
            <span className="muted">
              . {line.bad.name.trim() ? `Say what \u201c${line.bad.name}\u201d should look for` : 'Give the new step a name'}
            </span>
          )}
        </p>
        {line.undo && (
          <button className="quiet" disabled={line.busy} onClick={line.undo}>
            Undo
          </button>
        )}
        <button className="quiet" disabled={line.busy} onClick={line.discard}>
          Discard
        </button>
        <button className="primary" disabled={line.busy || !!line.bad} onClick={() => void line.apply()}>
          Apply{line.steps.length || line.held.length ? ` as version ${ways.length + 2}` : ''}
        </button>
      </div>
      {!brief && line.said && <p className="said">{line.said}</p>}
      {!line.bad && !brief && (
        <ul>
          {line.list.map((x) => (
            <li key={x}>{x}</li>
          ))}
          <li className="muted">It counts from the next look on, in all your products. Everything else on the way stays as it is.</li>
        </ul>
      )}
      <ActionError error={line.error} />
    </section>
  )
}
/** One step of the owner's: what it looks for, where it stands, when it is needed, and what becomes of what it finds. */
export function OwnEditor({
  line,
  s,
  harms,
  looked,
}: {
  line: Line
  s: OwnStep
  harms: [Harm, string, string][]
  looked: Practice['looked'][string] | undefined
}) {
  const row = line.steps.filter((x) => x.at === s.at),
    i = row.indexOf(s),
    box = useRef<HTMLElement>(null),
    set = (x: Partial<OwnStep>) => line.put({ ...s, ...x }),
    blank = !s.name && !s.text
  return (
    <section id="own-step" ref={box} className="step own-step" aria-label={s.name || 'New step'}>
      <button className="quiet icon-button shut" aria-label="Close this step" onClick={() => line.open(null)}>
        <Icon name="close" />
      </button>
      <div>
        <label htmlFor="own-name">Name</label>
        <input
          id="own-name"
          autoFocus={blank}
          maxLength={40}
          value={s.name}
          placeholder="Privacy"
          onChange={(e) => set({ name: e.target.value })}
        />
        <label htmlFor="own-text">What should it look for?</label>
        <textarea
          id="own-text"
          rows={4}
          maxLength={2000}
          value={s.text}
          placeholder="Is anything kept about a person that the product does not need?"
          onChange={(e) => set({ text: e.target.value })}
        />
        {blank && (
          <div className="ideas">
            <span className="muted">Or start from</span>
            {IDEAS.map((x) => (
              <button key={x.name} className="key" onClick={() => set(x)}>
                {x.name}
              </button>
            ))}
          </div>
        )}
        {looked?.last && <p className="muted">Last time: {looked.last}</p>}
        <div className="row">
          {i > 0 && (
            <button className="quiet" onClick={() => line.move(s.id, -1)}>
              Earlier
            </button>
          )}
          {i < row.length - 1 && (
            <button className="quiet" onClick={() => line.move(s.id, 1)}>
              Later
            </button>
          )}
          <button className="quiet" onClick={() => line.drop(s.id)}>
            Take it out
          </button>
        </div>
      </div>
      <div>
        <fieldset>
          <legend>Where it stands</legend>
          <div className="picks three">
            {(['plan', 'work', 'release'] as const).map((x) => (
              <label key={x} className="pick">
                <input type="radio" name="own-at" checked={s.at === x} onChange={() => set({ at: x })} />
                <span>
                  <b>{PLACE[x].name}</b>
                  <small>{PLACE[x].says}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {s.at !== 'plan' && (
          <fieldset>
            <legend>Only when a change touches</legend>
            <div className="touch">
              {harms.map(([h, name]) => (
                <label key={h}>
                  <input
                    type="checkbox"
                    checked={s.when.includes(h)}
                    onChange={(e) => set({ when: harms.map(([x]) => x).filter((x) => (x === h ? e.target.checked : s.when.includes(x))) })}
                  />
                  <span>{name}</span>
                </label>
              ))}
            </div>
            <div className="touch size" role="radiogroup" aria-label="And is of this size">
              {[...new Set([0, 20, 100, s.over])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <label key={n}>
                    <input type="radio" name="own-over" checked={s.over === n} onChange={() => set({ over: n })} />
                    <span>{n ? `More than ${n} lines` : 'Any size'}</span>
                  </label>
                ))}
            </div>
            <p className="muted">
              {s.when.length || s.over
                ? 'Other changes go past it. This is read from the code itself.'
                : 'Nothing chosen: it looks at every change.'}
            </p>
          </fieldset>
        )}
        <fieldset>
          <legend>When it finds something serious</legend>
          <div className="picks">
            {(
              [
                [true, 'Send the work back', 'It is put right before it goes on.'],
                [false, 'Write it down', 'It goes on, and you find it under Issues.'],
              ] as const
            ).map(([v, name, says]) => (
              <label key={name} className="pick">
                <input type="radio" name="own-stops" checked={s.stops === v} onChange={() => set({ stops: v })} />
                <span>
                  <b>{name}</b>
                  <small>{says}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </section>
  )
}
