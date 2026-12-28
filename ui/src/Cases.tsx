import type { Cases } from './cases.ts'
import { plural } from './format.ts'

/** What a check tried, case by case: only what came out differently, side by side. */
export function CaseList({ of }: { of: Cases }) {
  return (
    <>
      <p className="fact-lead">
        {of.all.length}
        {of.cut ? ' or more' : ''} cases tried
      </p>
      <ol className="cases">
        {of.all.slice(0, 5).map((c, i) => (
          <li key={i}>
            <p className="case-given">
              {c.given.map((g, k) => (
                <code key={k}>{g}</code>
              ))}
            </p>
            {(c.apart.length > 0 || c.came.length > 0) && (
              <dl>
                {c.apart.flatMap((a) =>
                  a.sides.map(([side, v]) => (
                    <div key={a.of + side} className={v === 'nothing' ? 'none' : undefined}>
                      <dt>
                        {side}, {a.of.toLowerCase()}
                      </dt>
                      <dd>{v}</dd>
                    </div>
                  )),
                )}
                {c.came.slice(0, 4).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {c.same > 0 && (
              <small>
                {c.apart.length ? `${plural(c.same, 'other result')} the same on both sides` : 'Every result the same on both sides'}
              </small>
            )}
          </li>
        ))}
      </ol>
      {of.all.length > 5 && <p className="coda">and {of.all.length - 5} more</p>}
      {of.cut && <p className="coda">A long answer. Its end was not recorded.</p>}
    </>
  )
}
