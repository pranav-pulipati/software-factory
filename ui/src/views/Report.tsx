import { Talk } from './Talk.tsx'
import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Practice, Ask, ChangeReport, Harm, Level, ProjectView, ReadFirst, ReelStep, RiskArea } from '../../../src/kernel/types.ts'
import { brief } from '../../../src/kernel/text.ts'
import { api, post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { href } from '../router.ts'
import type { Route } from '../router.ts'
import { Trade } from '../marks.tsx'
import { cap, called, duration, modelName, money, plural, stop, when, words } from '../format.ts'
import { typographic, workName } from '../sentences.ts'
import { ActionError, Confirm, Icon, Loading, Mark, Problem, coded, useAction, useLoad } from '../ui.tsx'
import { usePictures } from '../pictures.tsx'
import { differences } from '../difference.ts'
import { facts } from '../facts.ts'
import { Caption, Exchange, Said, named, opening, plainValue, useTall, useTries } from '../reel.tsx'
import { Answers, TryFirst } from './Decide.tsx'
import { PutRight } from './Plan.tsx'
import { Large, Slide, Strip, useMoments } from './Moments.tsx'
import { Sections } from './Sections.tsx'

const HARM: Record<Harm, { name: string; at: string; why: string }> = {
  access: { name: 'Sign-in and rights', at: 'sign-in and rights', why: 'a mistake there could let the wrong person in' },
  stored: { name: 'Stored data', at: 'stored data', why: 'a mistake there can damage what people saved' },
  outside: { name: 'Input from outside', at: 'what comes in from outside', why: 'a mistake there can be used against it' },
  relied: { name: 'What others rely on', at: 'what others rely on', why: 'other programs may depend on it' },
  behaviour: { name: 'How it behaves', at: 'how it behaves', why: 'people would notice a mistake' },
  looks: { name: 'How it looks', at: 'how it looks', why: 'a mistake can be seen, and does no damage' },
  words: { name: 'Tests and text', at: 'tests and text', why: 'nothing runs from it' },
}
/** New promises, and older ones that it words anew. */
const promised = (r: ChangeReport) => {
  const n = r.promises.filter((x) => x.fresh).length,
    m = r.promises.length - n
  return [n || !m ? (n ? plural(n, 'new requirement') : 'No new requirement') : '', m ? `${plural(m, 'requirement')} changed` : '']
    .filter(Boolean)
    .join(', ')
}
const LEVEL: Record<Level, string> = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' }

/** Three shapes, so that a level is read without its colour. */
export const Risk = ({ level, label = true }: { level: Level; label?: boolean }) => (
  <span className={`risk risk-${level}`}>
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {level === 'high' ? (
        <path d="M8 1.6 15 14H1z" />
      ) : level === 'medium' ? (
        <path d="M8 1 15 8 8 15 1 8z" />
      ) : (
        <circle cx="8" cy="8" r="6" />
      )}
    </svg>
    {label && LEVEL[level]}
  </span>
)

const CELLS = 56
/** One light for each changed line, in their order: lit when it ran while a promise was tried. A long file puts several lines into one light. */
function Lines({ marks }: { marks: string }) {
  const n = Math.min(CELLS, marks.length),
    cells = Array.from({ length: n }, (_, i) => marks.slice(Math.floor((i * marks.length) / n), Math.floor(((i + 1) * marks.length) / n)))
  return (
    <span className="lines" style={{ '--cells': CELLS } as CSSProperties} aria-hidden="true">
      {cells.map((c, i) => (
        <i key={i} className={/^u+$/.test(c) ? 'unknown' : c.includes('n') ? (/r/.test(c) ? 'half' : 'dark') : ''} />
      ))}
    </span>
  )
}
const range = (spans: string) => {
  const all = spans.split(','),
    some = all.slice(0, 3).map((x) => x.replace('-', ' to ')),
    one = all.length === 1 && !all[0]!.includes('-')
  return `${one ? 'Line' : 'Lines'} ${some.length > 1 && all.length <= 3 ? `${some.slice(0, -1).join(', ')} and ${some.at(-1)}` : some.join(', ')}${all.length > 3 ? ` and ${plural(all.length - 3, 'more place')}` : ''}`
}

function areaSays(a: RiskArea): string {
  if (a.tried === null)
    return a.harm === 'looks'
      ? `${plural(a.lines, 'line')}. Judged by eye, in the pictures.`
      : a.harm === 'words'
        ? `${plural(a.lines, 'line')} that nothing runs from.`
        : `${plural(a.lines, 'line')}. What only describes the code cannot be followed.`
  if (!a.lines) return `${plural(a.removed, 'line')} taken out.`
  const by = a.promises.length ? plural(a.promises.length, 'test') : 'the tests'
  return `${a.tried === a.lines ? (a.lines === 1 ? 'Its one line was' : a.lines === 2 ? 'Both lines were' : `All ${a.lines} lines were`) : a.tried ? `${a.tried} of ${a.lines} lines were` : `None of ${plural(a.lines, 'line')} was`} used by ${by}.${a.missed ? ` ${plural(a.missed, 'bug')} injected here went unnoticed.` : ''}`
}
/** What the level rests on, in one sentence. */
function verdict(r: NonNullable<ChangeReport['risk']>, followed: boolean): string {
  const code = r.areas.filter((a) => a.tried !== null),
    all = code.reduce((n, a) => n + a.lines, 0),
    ran = code.reduce((n, a) => n + a.tried!, 0),
    top = r.areas[0]
  if (!followed) return 'How much of it the tests use was not measured yet.'
  if (!all || !top) return 'No line of it runs in the product.'
  const seen =
    ran === all
      ? all === 1
        ? 'The tests used its one line of code'
        : `The tests used all ${all} lines of its code`
      : `The tests used ${ran} of its ${all} lines of code`
  return r.level === 'low'
    ? `${seen}, and none of it touches sign-in, stored data or what comes in from outside.`
    : r.level === 'high' && top.tried !== null && top.tried < top.lines
      ? `${seen}. Some of the rest touches ${HARM[top.harm].at}: ${HARM[top.harm].why}.`
      : `${seen}. It touches ${HARM[top.harm].at}, and ${HARM[top.harm].why}.`
}

/** The lines nobody has seen running, as they stand. */
const Dark = ({ gap }: { gap: ChangeReport['gaps'][number] }) => (
  <pre className="dark-lines" tabIndex={0} aria-label={`Lines of ${gap.file} that never ran`}>
    {gap.lines.map((l, i) => (
      <span key={l.n} className={l.dark ? 'dark' : undefined}>
        {i > 0 && gap.lines[i - 1]!.n < l.n - 1 && <i>{'\n'}</i>}
        <b>{l.n}</b>
        {l.text || ' '}
        {'\n'}
      </span>
    ))}
  </pre>
)
function File({
  id,
  f,
  commit,
  gap,
}: {
  id: string
  f: ReadFirst
  commit: string | undefined
  gap?: ChangeReport['gaps'][number] | undefined
}) {
  const first = Number(/^\d+/.exec(f.untried)?.[0]) || null,
    worst = f.harms.find((h) => ['access', 'stored', 'outside'].includes(h)),
    cut = f.file.lastIndexOf('/') + 1
  return (
    <li>
      <Risk level={f.level} label={false} />
      <a className="path" href={first ? href(id, 'code', { file: f.file, line: first }) : href(id, 'code', { commit, file: null })}>
        <span>{f.file.slice(0, cut)}</span>
        {f.file.slice(cut)}
      </a>
      <p>
        {worst && <>Touches {HARM[worst].at}. </>}
        {f.untried
          ? `No test used ${range(f.untried).toLowerCase()}.`
          : f.tried === null
            ? f.harms[0] === 'looks'
              ? 'Judged by eye.'
              : 'Cannot be followed.'
            : `${f.lines === 1 ? 'Its line was' : f.lines === 2 ? 'Both lines were' : `All ${f.lines} lines were`} checked.`}
        {f.missed ? ` ${plural(f.missed, 'injected bug')} went unnoticed.` : ''}
      </p>
      <Lines marks={f.marks} />
      {gap && <Dark gap={gap} />}
    </li>
  )
}

/** What there is to see of a change: one moment here, the others under it, and all of them large. */
function Compare({ project, r }: { project: string; r: ChangeReport }) {
  const { all, have, ready } = useMoments(project, r),
    [at, setAt] = useState(0),
    [large, setLarge] = useState(false),
    m = all[at] ?? all[0],
    tall = useTall(have.get(m?.after ?? ''))
  if (!m)
    return ready ? null : (
      <section className="compare-moment" aria-label="Before and after">
        <div className="window" />
      </section>
    )
  return (
    <section
      className={`compare-moment${tall ? ' tall' : ''}`}
      aria-label="Before and after"
      style={tall ? ({ '--tall': Math.min(tall, 2.2) } as CSSProperties) : undefined}
    >
      {tall ? (
        <div className="shown-pair phones">
          {(['before', 'after'] as const).map((side) => (
            <figure key={side} className={side}>
              <figcaption>
                <b>{side === 'before' ? (r.shown || r.was ? `Version ${r.shown?.version ?? r.was}` : 'Before') : 'With this change'}</b>
                {m.says && <span>{typographic(m.says[side])}</span>}
              </figcaption>
              <div className="screen">{have.get(m[side]) && <img src={have.get(m[side])} alt={m.says?.[side] ?? m.title} />}</div>
            </figure>
          ))}
        </div>
      ) : (
        <>
          <Slide key={m.after} m={m} have={have} version={r.shown?.version ?? r.was} />
          {m.says && (
            <div className="pair-words">
              {(['before', 'after'] as const).map((side) => (
                <figcaption key={side}>
                  <b>{side === 'before' ? `Version ${r.shown?.version}` : 'With this change'}</b>
                  <span>{typographic(m.says![side])}</span>
                </figcaption>
              ))}
            </div>
          )}
        </>
      )}
      {!m.says && <p>{typographic(m.title)}</p>}
      <div className="evidence-keys">
        {all.length > 1 && <Strip all={all} have={have} at={at} pick={setAt} />}
        <button className="key" onClick={() => setLarge(true)}>
          <Icon name="open" />
          Compare large
        </button>
      </div>
      {!!r.shown?.round?.looked && (
        <p className="compared">
          {plural(r.shown.round.looked, 'page')} compared on both versions.{' '}
          {ready
            ? all.length > 1
              ? `${plural(all.length - 1, 'other page')} ${all.length === 2 ? 'looks' : 'look'} different too.`
              : 'No other page looks different.'
            : ''}
        </p>
      )}
      {large && (
        <Large
          project={project}
          all={all}
          have={have}
          at={at}
          version={r.shown?.version ?? r.was}
          pick={setAt}
          close={() => setLarge(false)}
        />
      )}
    </section>
  )
}
/** Without pictures, a change is shown by what the product says now. */
function Says({ id, claims }: { id: string; claims: string[] }) {
  const { reel, data } = useTries(id, claims)
  if (!data || !reel.steps.length) return null
  return (
    <section className="says" aria-label="What it does now">
      <Exchange reel={reel} />
      <Caption reel={reel} />
      <p>
        {data.claim.title} <a href={href(id, 'promises', { claim: data.claim.id })}>See the whole trial</a>
      </p>
    </section>
  )
}

/** What the same check met on the version from before, and what it meets now. */
function Firsts({ r }: { r: ChangeReport }) {
  const all = r.firsts.filter((x) => !x.already && (x.now.step || x.was.step)),
    [at, setAt] = useState(0),
    x = all[at] ?? all[0]
  if (!x) return null
  // Both were asked the same thing. Where the old version could not even get that far, each says where it stood.
  const found = (t: ChangeReport['firsts'][number]['was']) =>
      t.saw ? plainValue(t.saw) || (x.was.wanted ? named(t.saw, x.was.wanted) : '') : '',
    same = !!x.was.says && x.was.says === x.now.says,
    differ =
      same && x.was.step?.code === x.now.step?.code ? differences(x.was.step?.output ?? '', x.now.step?.output ?? '', x.was.says) : [],
    side = (name: string, t: ChangeReport['firsts'][number]['was'], good: boolean) => (
      <figure>
        <figcaption>
          <Mark state={good ? 'proven' : 'refuted'} label={false} />
          <b>{name}</b>
          <span>
            {same ? (good ? 'Works' : 'Does not work') : t.says && opening(t.says)}
            {same && !differ.length && found(t) && `. Found: ${found(t)}`}
          </span>
        </figcaption>
        {differ.length ? (
          <div className="exchange">
            <p className="asked">
              <b>{x.now.step?.what}</b>
            </p>
            <dl className="told-facts">
              {differ.slice(0, 5).map((d, i) => (
                <div key={i} className="hit">
                  <dt>
                    {cap(d.of)}
                    {d.what && <span>{d.of ? `, ${d.what}` : cap(d.what)}</span>}
                  </dt>
                  <dd>{good ? d.now : d.was}</dd>
                </div>
              ))}
            </dl>
            {differ.length > 5 && <p className="coda">and {plural(differ.length - 5, 'more difference')}</p>}
          </div>
        ) : t.step ? (
          <Said step={t.step} about={x.now.says} plain />
        ) : (
          <div className="exchange">
            <p>It got no further than the start.</p>
          </div>
        )}
      </figure>
    )
  return (
    <section className="firsts" aria-label="Before and after">
      <h3>{same ? opening(x.now.says) : typographic(x.title)}</h3>
      <div>
        {side(r.was ? `Version ${r.was}` : 'Before', x.was, false)}
        {side('With this change', x.now, true)}
      </div>
      {all.length > 1 && (
        <ul>
          {all.map((y, i) => (
            <li key={y.claim}>
              <button className="quiet" aria-pressed={i === at} onClick={() => setAt(i)}>
                <Mark state="proven" label={false} />
                <span>{called({ title: y.title, data: { name: r.promises.find((q) => q.id === y.claim)?.name ?? null } })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
/** What one side answered, no more than decides: the fields that differ, or, where one side refused, what each said. */
function Answered({ step, differ, about }: { step: ReelStep; differ: { of: string; what: string; is: string }[]; about: string }) {
  const refused = differ.some((d) => /^(present|missing)$/.test(d.is)),
    told = facts(step.output ?? '', about),
    rows =
      refused || !differ.length
        ? (told?.rows ?? [])
            .filter(([, v]) => v && v !== 'none' && v !== 'null')
            .slice(0, 3)
            .map(([k, v]) => [k, v] as const)
        : differ.slice(0, 4).map((d) => [cap(d.of ? (d.what ? `${d.of}, ${d.what}` : d.of) : d.what), d.is] as const)
  return (
    <div className="exchange">
      {told?.lead && refused && <p className="answered">{opening(told.lead)}</p>}
      {rows.length > 0 && (
        <dl className="told-facts">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {!rows.length && !told?.lead && step.code !== undefined && <p className="answered">Answered {step.code}</p>}
    </div>
  )
}
/** The same short walk through the product, without the change and with it. */
function ShownPair({ project, r }: { project: string; r: ChangeReport }) {
  const x = r.shown!,
    names = [x.before.frame, x.after.frame].flatMap((f) => f ?? []),
    have = usePictures(project, names),
    tall = useTall(have.get(x.after.frame ?? '')),
    filmed = names.length === 2
  const differ = filmed ? [] : differences(x.before.step?.output ?? '', x.after.step?.output ?? '', x.says),
    exact = !filmed && x.before.step && x.after.step && x.before.step.what === x.after.step.what
  const words = (t: ChangeReport['shown'] & object, side: 'before' | 'after') => (
    <figcaption>
      <b>{side === 'before' ? `Version ${t.version}` : 'With this change'}</b>
      <span>{typographic(t[side].says)}</span>
    </figcaption>
  )
  if (exact) {
    const steps = { before: x.before.step!, after: x.after.step! }
    return (
      <section className="one-question" aria-label="Before and after">
        {words(x, 'before')}
        {words(x, 'after')}
        <p className="shared">
          {steps.after.kind === 'ask' ? (
            <>
              Both were asked <code>{steps.after.what}</code>
            </>
          ) : (
            'Both ran the same program'
          )}
        </p>
        {(['before', 'after'] as const).map((side) => (
          <Answered
            key={side}
            step={steps[side]}
            differ={differ.map((d) => ({ of: d.of, what: d.what, is: side === 'after' ? d.now : d.was }))}
            about={x.says}
          />
        ))}
      </section>
    )
  }
  return (
    <section
      className={`shown-pair${filmed ? ' phones' : ' spoken'}`}
      aria-label="Before and after"
      style={tall ? ({ '--tall': Math.min(tall, 2.2) } as CSSProperties) : undefined}
    >
      {(['before', 'after'] as const).map((side) => (
        <figure key={side} className={side}>
          {words(x, side)}
          {filmed && <div className="screen">{have.get(x[side].frame!) && <img src={have.get(x[side].frame!)} alt={x[side].says} />}</div>}
        </figure>
      ))}
    </section>
  )
}
/** The difference a change makes, the best way it can be shown. */
function Difference({ project, r, web }: { project: string; r: ChangeReport; web: boolean }) {
  if (r.shown?.before.frame && r.shown.after.frame) return <Compare project={project} r={r} />
  if (r.shown) return <ShownPair project={project} r={r} />
  // What is new and failed before says more than a page that merely looks different now.
  const tried = r.firsts.filter((x) => !x.already),
    seen = r.pairs.some((x) => tried.some((y) => y.claim === x.claim))
  if (!seen && tried.some((x) => x.now.step || x.was.step)) return <Firsts r={r} />
  if (r.pairs.length) return <Compare project={project} r={r} />
  return !web && r.promises.length ? <Says id={project} claims={r.promises.map((c) => c.id)} /> : null
}
/** The case for one decision, beside its question: the difference it makes, and what nobody has tried. */
export function Evidence({
  project,
  change,
  points = [],
}: {
  project: string
  change: string
  /** What was found out about the part that made somebody ask. */ points?: string[]
}) {
  const { state } = useStore(),
    { data: r, error, reload } = useLoad<ChangeReport>(`/projects/${project}/changes/${change}`, state)
  useEffect(() => {
    if (!r?.following) return
    const t = setTimeout(reload, 4000)
    return () => clearTimeout(t)
  }, [r])
  if (error)
    return (
      <aside className="case">
        <Problem error={error} retry={reload} />
      </aside>
    )
  if (!r)
    return (
      <aside className="case">
        <Loading label="Loading what was tried" />
      </aside>
    )
  const gap = r.gaps[0],
    dark = gap?.lines.filter((l) => l.dark).length ?? 0
  // Where everything that touches the dangerous part ran, a line nobody tried lies beside it, and that is said.
  const wary = r.risk?.areas.filter((a) => ['access', 'stored', 'outside'].includes(a.harm)) ?? [],
    risky = !wary.length || wary.some((a) => a.tried === null || a.tried < a.lines),
    touched = wary.map((a) => HARM[a.harm].at).join(' or ')
  return (
    <aside className="case" aria-label="What was tried">
      <Difference project={project} r={r} web={false} />
      {r.following && !r.firsts.length && r.promises.length > 0 && (
        <p className="muted">The new requirements are being tried on the version from before, to show the difference.</p>
      )}
      <details className="rests-on">
        <summary>What this rests on{r.risk && <Risk level={r.risk.level} />}</summary>
        <ul className="points">
          {points.map((x) => (
            <li key={x}>{coded(stop(x))}</li>
          ))}
          {r.risk && (
            <li>
              {promised(r)}, in {plural(r.risk.reading.length, 'file')}.
            </li>
          )}
        </ul>
        {gap && (
          <section>
            <h3>{dark === 1 ? 'No test used one line' : `No test used ${dark} lines`}</h3>
            <p className="muted">
              {risky ? `${gap.file} ` : `${gap.file}. It does not touch ${touched}. `}
              {r.gaps.length > 1 && `${plural(r.gaps.length - 1, 'other file')} too.`}
            </p>
            <Dark gap={gap} />
          </section>
        )}
      </details>
    </aside>
  )
}

/** Something the factory decided by itself, said in full, with the way to have it otherwise. */
function Settled({ d, change }: { d: ChangeReport['decisions'][number]; change: (text: string) => Promise<void> }) {
  const [open, setOpen] = useState(false),
    [text, setText] = useState(''),
    [sent, setSent] = useState(false),
    { busy, error, act } = useAction()
  return (
    <li>
      <b>{typographic(d.title)}</b>
      <p>{coded(typographic(stop(d.choice)))}</p>
      <div className="row">
        <details>
          <summary>Why</summary>
          <p className="muted">
            {coded(typographic(stop(d.reason)))}
            {d.alternatives && (
              <> Instead of: {coded(typographic(stop(d.alternatives.charAt(0).toLowerCase() + d.alternatives.slice(1))))}</>
            )}
          </p>
        </details>
        {sent ? (
          <span className="muted">Being changed</span>
        ) : (
          !open && (
            <button className="quiet" onClick={() => setOpen(true)}>
              Change this
            </button>
          )
        )}
      </div>
      {open && !sent && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim())
              void act(async () => {
                await change(`About your decision "${d.title}": ${text.trim()}`)
                setSent(true)
              })
          }}
        >
          <textarea
            autoFocus
            rows={2}
            value={text}
            aria-label={`What should be different about: ${d.title}`}
            placeholder="How should it be?"
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row">
            <button className="primary" disabled={busy || !text.trim()}>
              Change it
            </button>
            <button type="button" className="quiet" onClick={() => setOpen(false)}>
              Leave it
            </button>
          </div>
        </form>
      )}
      <ActionError error={error} />
    </li>
  )
}
function Body({ view, id, version }: { view: ProjectView; id: string; version: string }) {
  const practice = useLoad<Practice>('/practice'),
    project = view.project.id,
    { data: r, error, reload } = useLoad<ChangeReport>(`/projects/${project}/changes/${id}`, version),
    { busy, error: failed, act } = useAction(),
    waits = useLoad<Ask[]>(r?.status === 'held' ? '/inbox' : null, version),
    ask = waits.data?.find((a) => a.project === project && a.change === id)
  // While its lines are being followed, look again.
  useEffect(() => {
    if (!r?.following) return
    const t = setTimeout(reload, 4000)
    return () => clearTimeout(t)
  }, [r])
  if (error) return <Problem error={error} retry={reload} />
  if (!r) return <Loading label="Loading the change" />
  const mean = (x: string) => practice.data?.stations.find((s) => s.id === x)?.seconds ?? 0,
    each = mean('build') && mean('try') ? `${Math.max(1, Math.round((mean('build') + mean('try')) / 60))} min` : ''
  const first = r.risk?.reading.filter((f) => f.level !== 'low') ?? [],
    rest = r.risk?.reading.filter((f) => f.level === 'low') ?? [],
    commit = r.commits[0],
    untried = r.risk?.areas.reduce((n, a) => n + (a.tried === null ? 0 : a.lines - a.tried), 0) ?? 0,
    missed = r.risk?.areas.reduce((n, a) => n + a.missed, 0) ?? 0
  const prove = () =>
    void act(async () => {
      await post(`/projects/${project}/changes/${id}/prove`)
      await refresh()
    })
  const facts = [
    r.status === 'declined' && r.delivered
      ? `Taken back. It was delivered ${when(r.delivered)}`
      : r.version !== null
        ? `In version ${r.version} since ${when(r.delivered ?? r.asked)}`
        : r.delivered
          ? r.unreleased
            ? `In the code since ${when(r.delivered)}, and in no released version yet`
            : `Delivered ${when(r.delivered)}`
          : r.status === 'held'
            ? `Asked for ${when(r.asked)}`
            : r.status === 'declined'
              ? `Not released, as you decided. Asked for ${when(r.asked)}`
              : `${r.stopped ? 'Stopped' : words(r.status)}, asked for ${when(r.asked)}`,
    r.seconds ? `${duration(0, r.seconds * 1000)} from your words to the result` : '',
    r.costUsd ? `${money(r.costUsd)} of model use` : '',
  ].filter(Boolean)
  // One thing at a time is done to a product, so a release may have to wait for something else.
  const going = view.runs.find((x) => x.workflow === 'release' && ['queued', 'running', 'waiting', 'parked'].includes(x.status)),
    before =
      going?.status === 'queued'
        ? view.runs.find((x) => x.id !== going.id && ['running', 'waiting', 'parked'].includes(x.status))
        : undefined
  return (
    <div className="report">
      <div className="report-body">
        <div>
          <div className="report-head">
            {r.shown && <p className="says-it">{typographic(r.shown.says)}</p>}
            <p className="lede">
              {facts.map((f, i) => (
                <span key={i}>{stop(f)} </span>
              ))}
              {r.run && !r.delivered && <a href={href(project, 'operate', { at: 'runs', run: r.run })}>See the work</a>}{' '}
              {r.commits.length > 0 && (
                <button
                  className="link hand-on"
                  disabled={busy}
                  title="One file with the pictures, the requirements and the open doubts. It opens anywhere, without Ptah."
                  onClick={() =>
                    void act(async () => {
                      const f = await api<{ name: string; html: string }>('GET', `/projects/${project}/changes/${id}/page`),
                        a = document.createElement('a')
                      a.href = URL.createObjectURL(new Blob([f.html], { type: 'text/html' }))
                      a.download = f.name
                      a.click()
                      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                    })
                  }
                >
                  Save it to share
                </button>
              )}
            </p>
            {r.request.trim() !== r.title.trim() && (
              <details className="wanted">
                <summary>What you asked for</summary>
                <p>{r.request}</p>
              </details>
            )}
          </div>
          {r.stopped && (
            <section className="halted">
              <h3>Why it stopped</h3>
              <p>{r.stopped.why}</p>
              {r.stopped.points.length > 0 && (
                <ul>
                  {r.stopped.points.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              )}
              <div className="row">
                {r.stopped.tried > 1 && (
                  <a className="button primary" href={`#/inbox?at=${encodeURIComponent(`${project}/failed:${r.stopped.run}`)}`}>
                    Say what should be different
                  </a>
                )}
                <button
                  className={r.stopped.tried > 1 ? undefined : 'primary'}
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await post(`/runs/${r.stopped!.run}/retry`, {})
                      await refresh()
                    })
                  }
                >
                  Try again
                </button>
                <a className="button" href={href(project, 'operate', { at: 'runs', run: r.stopped.run })}>
                  See everything that was tried
                </a>
              </div>
            </section>
          )}
          {r.unreleased && (
            <section className="halted">
              <h3>The product you use does not have it yet</h3>
              <p>
                {!going
                  ? 'It is built and tested. Releasing it makes a new version of the product.'
                  : going.status === 'running'
                    ? 'It is being released now. Every requirement is tried once more first.'
                    : going.status === 'waiting'
                      ? 'The release waits for your decision.'
                      : before?.status === 'waiting'
                        ? `The release comes after \u201c${workName(before)}\u201d, which waits for your answer.`
                        : 'The release is next, as soon as the work before it is finished.'}
              </p>
              <div className="row">
                <button
                  className="primary"
                  disabled={busy || !!going}
                  onClick={() =>
                    void act(async () => {
                      await post(`/projects/${project}/release`)
                      await refresh()
                    })
                  }
                >
                  {going ? 'Release asked for' : 'Release it'}
                </button>
                {(going?.status === 'waiting' || before?.status === 'waiting') && (
                  <a className="button" href="#/inbox">
                    Answer
                  </a>
                )}
              </div>
            </section>
          )}
          <div className="differs">
            <Difference project={project} r={r} web={view.blueprint?.runtime.surface === 'web'} />
          </div>
          <section>
            {r.risk ? (
              <>
                <h3 className="risk-head" id="risk">
                  <Risk level={r.risk.level} />
                </h3>
                <p>{verdict(r.risk, !!r.followed)}</p>
                {!r.followed && r.delivered && (
                  <div className="row">
                    <button
                      disabled={busy || r.following}
                      onClick={() =>
                        void act(async () => {
                          await post(`/projects/${project}/trace`)
                          reload()
                        })
                      }
                    >
                      {r.following ? 'Following the lines' : 'Follow the lines now'}
                    </button>
                  </div>
                )}
                <ul className="areas">
                  {r.risk.areas
                    .filter((a) => a.harm !== 'words')
                    .map((a) => (
                      <li key={a.harm}>
                        <Risk level={a.level} label={false} />
                        <strong>{HARM[a.harm].name}</strong>
                        <p>
                          {a.how?.map((x) => (
                            <span key={x}>{stop(x)} </span>
                          ))}
                          {areaSays(a)}
                        </p>
                      </li>
                    ))}
                </ul>
                {(r.gaps.length > 0 || missed > 0) && (
                  <div className="lower">
                    <h4>What would lower it</h4>
                    <ul>
                      {r.gaps.length > 0 && (
                        <li>
                          <span>
                            {untried === 1 ? 'Try the one line' : `Try the ${untried} lines`} no test has used yet
                            <small>{`An engineer and a test writer${each ? `, about ${each} going by earlier work` : ''}. Then it comes back to you`}</small>
                          </span>
                          <button className="key" disabled={busy} title="Tests are added for these lines" onClick={prove}>
                            {untried === 1 ? 'Have it checked' : 'Have them checked'}
                          </button>
                        </li>
                      )}
                      {missed > 0 && (
                        <li>
                          <span>
                            Strengthen the tests that missed {plural(missed, 'injected bug')}
                            <small>A test writer, then the same bugs are injected again</small>
                          </span>
                          <button
                            className="key"
                            disabled={busy}
                            onClick={() =>
                              void act(async () => {
                                await post(`/projects/${project}/strength`)
                                await refresh()
                              })
                            }
                          >
                            Strengthen them
                          </button>
                        </li>
                      )}
                    </ul>
                  </div>
                )}
              </>
            ) : r.stopped ? null : (
              <>
                <h3>Nothing to judge yet</h3>
                <p>Its risk is counted from the finished code.</p>
              </>
            )}
            <ActionError error={failed} />
          </section>
          {r.risk && r.risk.reading.length > 0 && (
            <section className="reading">
              <h3>{first.length ? 'Read these first' : 'No file needs your eyes'}</h3>
              <p className="muted">
                {first.length
                  ? `${plural(first.length, 'file')} of ${r.risk.reading.length}. A lit line was used in a test, a dark one never was.`
                  : 'Every line that matters was used in a test.'}
              </p>
              {first.length > 0 && (
                <ul>
                  {first.map((f) => (
                    <File key={f.file} id={project} f={f} commit={commit} gap={r.gaps.find((g) => g.file === f.file)} />
                  ))}
                </ul>
              )}
              {rest.length > 0 && (
                <details>
                  <summary>{first.length ? `The other ${plural(rest.length, 'file')}` : plural(rest.length, 'file')}</summary>
                  <ul>
                    {rest.map((f) => (
                      <File key={f.file} id={project} f={f} commit={commit} />
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
          {commit && (
            <section className="row">
              <a className="button" href={href(project, 'code', { commit })}>
                Read the code
              </a>
              {r.status === 'delivered' && (
                <Confirm
                  disabled={busy}
                  confirm="Confirm: take it back in a new commit"
                  onConfirm={() =>
                    void act(async () => {
                      await post(`/projects/${project}/changes/${r.id}/take-back`)
                      await refresh()
                    })
                  }
                >
                  Take this change back
                </Confirm>
              )}
            </section>
          )}
          {r.agents.length > 0 && (
            <section>
              <h3>Who worked on it</h3>
              <ul className="who">
                {r.agents.map((a) => (
                  <li key={a.role + a.model}>
                    <span>
                      <Trade role={a.role} />
                      {a.sessions > 1 && `, ${a.sessions} times`}
                    </span>
                    <span className="muted">{modelName(a.model)}</span>
                    <span>{a.costUsd < 0.005 ? 'Under 1¢' : money(a.costUsd)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div>
          {ask && (
            <section className="owner-says glass" aria-label="Your decision">
              <h3>
                Your decision
                {r.risk && (
                  <a
                    href="#risk"
                    onClick={(e) => {
                      e.preventDefault()
                      document.getElementById('risk')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                  >
                    <Risk level={r.risk.level} />
                  </a>
                )}
              </h3>
              <Answers
                ask={ask}
                settle={async (choice, text) => {
                  await post(`/projects/${project}/settle`, { id: ask.id, choice, text })
                  await refresh()
                }}
              />
              <TryFirst project={project} />
            </section>
          )}
          {r.status !== 'declined' && r.commits.length > 0 && (
            <Talk
              project={project}
              r={r}
              reload={reload}
              wish={(text) =>
                ask
                  ? post(`/projects/${project}/settle`, { id: ask.id, choice: null, text })
                  : post(`/projects/${project}/changes`, { request: text })
              }
            />
          )}
          {r.decisions.length > 0 && (
            <section>
              <h3>{plural(r.decisions.length, 'decision')} made for you</h3>
              <ul className="settled-for-you">
                {r.decisions.map((d) => (
                  <Settled
                    key={d.title}
                    d={d}
                    change={async (text) => {
                      await (ask
                        ? post(`/projects/${project}/settle`, { id: ask.id, choice: null, text })
                        : post(`/projects/${project}/changes`, { request: text }))
                      await refresh()
                    }}
                  />
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3>{promised(r)}</h3>
            {!r.promises.length && <p>Nothing says what is new in it, so nothing tries that.</p>}
            <p className="muted">
              {r.kept
                ? `${plural(r.kept, 'earlier requirement')} ${r.kept === 1 ? 'was' : 'were'} tried again with it, and met.`
                : 'Earlier requirements are tried again before it is released.'}
            </p>
            {r.undone.length > 0 && (
              <>
                <p>
                  {plural(r.undone.length, 'earlier requirement')} {r.undone.length === 1 ? 'is' : 'are'} no longer met since commits that
                  did not come from Ptah. This change leaves {r.undone.length === 1 ? 'it' : 'them'} alone.
                </p>
                <ul className="claims">
                  {r.undone.map((c) => (
                    <li key={c.id}>
                      <a className="claim" title={c.title} href={href(project, 'promises', { claim: c.id })}>
                        <Mark state="refuted" />
                        <span>{c.title}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <ul className="claims">
              {r.promises.map((c) => (
                <li key={c.id}>
                  <a className="claim" title={c.title} href={href(project, 'promises', { claim: c.id })}>
                    <Mark state={c.state} />
                    <span>
                      {called({ title: c.title, data: { name: c.name } })}
                      {r.was && r.firsts.some((x) => x.claim === c.id && !x.already) && (
                        <small>The same test fails on version {r.was}</small>
                      )}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
          {r.caught.length > 0 && (
            <section>
              <PutRight caught={r.caught} done={r.status === 'delivered'} />
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

/** Every change that was asked for, each as one page a person can stand behind. */
export default function Report({ view, route }: { view: ProjectView; route: Route }) {
  const { events } = useStore(),
    all = [...view.changes].sort((a, b) => b.created - a.created),
    tag = events.findLast((e) => /^(evidence|task|change|run)\./.test(e.type))?.seq ?? 0
  const halted = (id: string) => {
    const last = view.runs.filter((x) => x.workflow !== 'talk' && x.input['change'] === id).sort((a, b) => b.created - a.created)[0]
    return last?.status === 'failed' || last?.status === 'cancelled'
  }
  const version = (c: ProjectView['changes'][number]) =>
    `${c.id}:${c.status}:${c.updated}:${view.releases.length}:${/delivered|done/.test(c.status) ? '' : tag}`
  return (
    <Sections
      name={`${view.project.id} changes`}
      to={route.at}
      sections={all.map((c) => {
        const t = typographic(brief(c.title)).replace(/:$/, '')
        return {
          id: c.id,
          title: t,
          note: /delivered|done/.test(c.status)
            ? ''
            : c.status === 'held'
              ? 'Waiting for you'
              : c.status === 'declined'
                ? 'Not released'
                : halted(c.id)
                  ? 'Stopped'
                  : words(c.status),
          body: <Body key={c.id} view={view} id={c.id} version={version(c)} />,
        }
      })}
    />
  )
}
