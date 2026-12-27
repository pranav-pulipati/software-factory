import type { ClaimTrace, Evidence, ProjectView } from '../../../src/kernel/types.ts'
import { href } from '../router.ts'
import { plural, short, when, words } from '../format.ts'
import { Artifact, Mark } from '../ui.tsx'
import { Close, Modal } from './Panel.tsx'

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))

/** Kept for whoever needs it, but never in the way of the answer. */
const INNER = new Set(['check', 'revision', 'productLog'])
const NAME: Record<string, string> = {
  productLog: 'What the product printed',
  check: 'Check fingerprint',
  pageErrors: 'Errors on the page',
  flaky: 'Did not give the same answer twice',
}

function Fields({ entries }: { entries: [string, unknown][] }) {
  return (
    <>
      {entries.map(([k, v]) => (
        <div key={k}>
          <h4>{NAME[k] ?? words(k)}</h4>
          {Array.isArray(v) && v.every((x) => typeof x === 'string') ? (
            <ul>
              {v.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          ) : typeof v === 'object' || String(v).length > 60 ? (
            <pre tabIndex={0}>{show(v)}</pre>
          ) : (
            <code>{show(v)}</code>
          )}
        </div>
      ))}
    </>
  )
}

function Record({ e, project, open }: { e: Evidence & { stale: boolean }; project: string; open: boolean }) {
  const all = Object.entries(e.data).filter(
    ([k, v]) =>
      k !== 'statement' && k !== 'reel' && k !== 'around' && v !== null && v !== '' && v !== false && !(Array.isArray(v) && !v.length),
  )
  const told = all.filter(([k]) => !INNER.has(k)),
    inner = all.filter(([k]) => INNER.has(k))
  const around = e.data['around'] as { pages?: string[]; violations?: unknown[] } | undefined,
    filmed = Array.isArray(e.data['reel']) && e.data['reel'].length > 0
  // A candidate that was never merged proves nothing about the product, so it carries no proof mark.
  const attempt = e.kind === 'attempt'
  return (
    <details className="record" open={open}>
      <summary>
        <Mark state={attempt ? 'unproven' : !e.pass ? 'refuted' : e.stale ? 'stale' : 'proven'} label={!attempt} />
        <span>
          <strong>
            {attempt
              ? `Attempt ${e.pass ? 'passed' : 'failed'}, not merged`
              : e.pass
                ? e.stale
                  ? 'Passed, since expired'
                  : 'Passed'
                : 'Failed'}
          </strong>{' '}
          at <code>{short(e.commit)}</code>
        </span>
        <time>{when(e.ts)}</time>
      </summary>
      <p>{e.summary}</p>
      {!!around?.pages?.length && (
        <p>
          The pages it went through were also tried for accessibility:{' '}
          {around.violations?.length ? plural(around.violations.length, 'problem') : 'no problems'} on{' '}
          {around.pages.map((x, i) => (
            <span key={x}>
              {i > 0 && (i === around.pages!.length - 1 ? ' and ' : ', ')}
              <code>{x}</code>
            </span>
          ))}
          .
        </p>
      )}
      {!filmed && e.artifacts.map((a) => <Artifact key={a} project={project} name={a} />)}
      <Fields entries={told} />
      {inner.length > 0 && (
        <details className="inner">
          <summary className="muted">Technical details</summary>
          <Fields entries={inner} />
        </details>
      )}
    </details>
  )
}

const spoken = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`)
/** Everything behind the answer, for whoever wants it: the runs, the check itself, the work and the files. */
export function Details({ view, data, close }: { view: ProjectView; data: ClaimTrace; close: () => void }) {
  const project = view.project.id,
    runs = data.evidence.filter((e) => e.kind !== 'attempt')
  return (
    <Modal label="How it was checked" className="slideover details" close={close}>
      <header>
        <h2>How it was checked</h2>
        <Close close={close} label="Close" />
      </header>
      <div className="details-body">
        {runs.length > 0 && (
          <p className="tried-count">
            <b>
              {runs.filter((e) => e.pass).length} of {runs.length}
            </b>
            <span>
              {runs.length === 1 ? 'time it was tried on the product, it held' : 'times it was tried on the product, it held'}
              {data.releases.length > 0 && (
                <>. It is in {spoken(data.releases.map((r, i) => (i ? r.replace(/^Version /, '') : r.replace(/^V/, 'v'))))}</>
              )}
              .
            </span>
          </p>
        )}
        {!data.evidence.length && <p className="muted">Nothing has been run against this requirement.</p>}
        {data.evidence.map((e, i) => (
          <Record key={e.id} e={e} project={project} open={!i} />
        ))}
        <h3>The test</h3>
        {data.checkSource ? (
          <details>
            <summary>Show the test source</summary>
            <p className="muted">Written from the specification and hidden from the builder.</p>
            <pre tabIndex={0}>{data.checkSource}</pre>
          </details>
        ) : (
          <p className="muted">No test has been written yet.</p>
        )}
        <h3>The work</h3>
        {!data.tasks.length && <p className="muted">No task implements this requirement yet.</p>}
        <ul className="plain">
          {data.tasks.map((t) => (
            <li key={t.id}>
              <details>
                <summary>
                  <span>{t.title}</span>{' '}
                  <span className="muted">
                    {t.status}
                    {t.data.attempts > 1 ? `, ${plural(t.data.attempts, 'attempt')}` : ''}
                  </span>
                </summary>
                <p>{t.data.instructions}</p>
                {t.data.commit && (
                  <p className="muted">
                    Merged at <code>{short(t.data.commit)}</code>
                  </p>
                )}
                {t.data.lastFailure && (
                  <>
                    <h4>Last failure</h4>
                    <pre tabIndex={0}>{t.data.lastFailure}</pre>
                  </>
                )}
              </details>
            </li>
          ))}
        </ul>

        {data.files.length > 0 && (
          <details>
            <summary>{plural(data.files.length, 'file')} it touches</summary>
            <ul className="plain files">
              {data.files.map((f) => (
                <li key={f}>
                  <a href={href(project, 'code', { file: f })}>
                    <code>{f}</code>
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Modal>
  )
}
