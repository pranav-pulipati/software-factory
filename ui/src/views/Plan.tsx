import type { ReactNode } from 'react'
import type { Caught, ProjectView } from '../../../src/kernel/types.ts'
import { plural, points, stop } from '../format.ts'
import { plainText, typographic } from '../sentences.ts'
import Anatomy from './Anatomy.tsx'
import { Sections } from './Sections.tsx'
import type { Section } from './Sections.tsx'

/** One subject of the plan: its name on the left, what was settled on the right. */
const Row = ({ title, items, children }: { title: string; items?: string[]; children?: ReactNode }) =>
  items && !items.length ? null : (
    <section>
      <h3>{title}</h3>
      <div>
        {children}
        {items && (
          <ul>
            {items.map((i) => (
              <li key={i}>{typographic(i)}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
/** The first sentence of a text says what it is. The rest explains. */
const opening = (text: string) => {
  const m = /^(.{20,170}?[.!?])\s+(?=[A-Z])/s.exec(text)
  return m ? { first: m[1]!, rest: text.slice(m[0].length) } : text.length <= 170 ? { first: text, rest: '' } : { first: '', rest: text }
}

const BY = {
  security: 'Found by the security review',
  design: 'Found by the design review',
  reader: 'Found by the senior reviewer',
  check: 'Found by a hidden test',
  build: 'Found by the clean build',
  scan: 'Found by a scan',
}
/** What was wrong when the work was handed in. Nobody else would ever hear of it, and it is what the checking is for. */
export function PutRight({ caught, done }: { caught?: Caught[]; done: boolean }) {
  return caught?.length ? (
    <div className="put-right">
      <h4>{done ? `Put right before it was accepted` : 'To be put right'}</h4>
      <ul>
        {caught.map((c, i) => (
          <li key={i}>
            <details>
              <summary>
                <span>{plainText(c.title)}</span>
                <small className="muted">{BY[c.by]}</small>
              </summary>
              <p className="told">{plainText(c.detail)}</p>
            </details>
          </li>
        ))}
      </ul>
    </div>
  ) : null
}

export default function Plan({ view, at }: { view: ProjectView; at: string | null }) {
  const { brief, findings, decisions, blueprint } = view
  const none = (text: string) => <p className="muted">{text}</p>
  const said = points(brief?.summary ?? '')
  // A repository that was brought in had no interview and no research. What was learned from reading it takes their place.
  const learned = !!view.project.settings.source
  const start = opening(learned ? (blueprint?.summary ?? '') : said.text)
  const limits = (
    <>
      <Row title="Left out" items={blueprint?.outOfScope ?? []} />
      <Row title="Risks" items={blueprint?.risks ?? []} />
    </>
  )
  const all: Section[] = [
    learned
      ? {
          id: 'about',
          title: 'What it is',
          heading: typographic(start.first) || undefined,
          body: blueprint ? (
            <div className="plan">
              {start.rest && <p className="lede">{typographic(start.rest)}</p>}
              <Row title="Who uses it">
                <p>{typographic(blueprint.users)}</p>
              </Row>
              <Row title="How it is made">
                <p>{typographic(blueprint.stack)}</p>
              </Row>
              {limits}
            </div>
          ) : (
            none('Your code is being read.')
          ),
        }
      : {
          id: 'brief',
          title: 'Brief',
          heading: typographic(start.first) || undefined,
          body: brief ? (
            <div className="plan">
              {start.rest && <p className="lede">{typographic(start.rest)}</p>}
              {said.items.length > 0 && <Row title="What it does" items={said.items} />}
              <Row title="The problem">
                <p>{typographic(brief.problem)}</p>
              </Row>
              <Row title="Who it is for">
                <p>{typographic(brief.users)}</p>
              </Row>
              <Row title="Success looks like" items={brief.success} />
              <Row title="Assumed" items={brief.assumptions} />
              <Row title="Fixed from the start" items={brief.constraints} />
              {limits}
            </div>
          ) : (
            none('No brief yet. It is written from your answers.')
          ),
        },
    { id: 'built', title: 'How it is built', heading: `How ${view.project.name} is built`, body: <Anatomy view={view} /> },
    {
      id: 'research',
      title: 'Research',
      note: findings.length ? String(findings.length) : '',
      body: findings.length ? (
        <ul className="entries">
          {findings.map((f) => (
            <li key={f.id}>
              <h3>{f.title}</h3>
              <p>{f.data.insight}</p>
              <p>
                <strong>What it means here:</strong> {f.data.implication}
              </p>
              {/^https?:\/\//.test(f.data.url) ? (
                <a href={f.data.url} target="_blank" rel="noreferrer">
                  {f.data.url}
                </a>
              ) : (
                <span className="muted">{f.data.url}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        none('No findings recorded yet.')
      ),
    },
    {
      id: 'decisions',
      title: 'Decisions',
      heading: decisions.length ? `${plural(decisions.length, 'decision')}, and the reasons` : undefined,
      about: decisions.length ? 'What was settled while it was planned. To have one otherwise, ask for a change.' : undefined,
      note: decisions.length ? String(decisions.length) : '',
      body: decisions.length ? (
        <div className="plan">
          {decisions.map((d) => (
            <Row key={d.id} title={d.title}>
              <p>
                <strong>{typographic(stop(d.data.choice))}</strong> {typographic(d.data.reason)}
              </p>
              <p className="muted">Also considered: {typographic(stop(d.data.alternatives))}</p>
            </Row>
          ))}
        </div>
      ) : (
        none('No decisions recorded yet.')
      ),
    },
  ]
  const sections = all.filter((s) => (s.id === 'research' ? findings.length > 0 : s.id !== 'built' || learned || view.releases.length > 0))
  return <Sections name={`${view.project.id}/plan`} sections={sections} to={at} />
}
