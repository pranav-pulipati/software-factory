import { useState } from 'react'
import type { CSSProperties } from 'react'
import type { Ask, WorkView } from '../../src/kernel/types.ts'
import { href } from './router.ts'
import { plural } from './format.ts'
import { Trade } from './marks.tsx'
import { doing, workName } from './sentences.ts'
import { Icon, useLoad } from './ui.tsx'
import { lasted } from './Lanes.tsx'
import { useStore } from './store.ts'

/** What can be done about a thing that waits, in the word for it. */
const DO: Record<Ask['kind'], string> = {
  question: 'Answer',
  blueprint: 'Review',
  design: 'Review',
  release: 'Review',
  failed: 'Look',
  incident: 'Look',
  rule: 'Decide',
  proposal: 'Decide',
}
const SHOWN = 4

/** What needs you and what is going on, on every page, each with the next thing to do about it. It opens where you are. */
export function Tray({ working }: { working: number }) {
  const { state } = useStore(),
    [open, setOpen] = useState(false),
    asks = state?.asks ?? 0
  return (
    <div className="tray">
      <button className="key tray-key" popoverTarget="tray" aria-expanded={open}>
        {working > 0 && <i aria-hidden="true" />}
        <span>
          <span>{plural(working, 'agent')} at work</span>
        </span>
        <Icon name="chevron" />
      </button>
      <div id="tray" popover="auto" className="tray-pane" onToggle={(e) => setOpen(e.newState === 'open')}>
        {open && <Lines asks={asks} />}
      </div>
    </div>
  )
}

function Lines({ asks }: { asks: number }) {
  const { state } = useStore(),
    { data } = useLoad<WorkView>('/work', state),
    waits = useLoad<Ask[]>(asks ? '/inbox' : null, state),
    names = new Map((state?.projects ?? []).map((c) => [c.project.id, c.project.name]))
  const runs = (data?.products ?? []).flatMap((p) =>
      p.resting ? [] : p.runs.filter((r) => r.run.status !== 'waiting').map((r) => ({ r, of: names.get(p.id) })),
    ),
    shut = () => document.getElementById('tray')?.hidePopover()
  return (
    <>
      {!!waits.data?.length && (
        <section>
          <h2>Needs you</h2>
          <ul>
            {waits.data.slice(0, SHOWN).map((a) => (
              <li key={`${a.project}/${a.id}`}>
                <a href={`#/inbox?at=${encodeURIComponent(`${a.project}/${a.id}`)}`} onClick={shut}>
                  <span>
                    <strong>{a.title}</strong>
                    <small>{names.get(a.project)}</small>
                  </span>
                  <b>{DO[a.kind]}</b>
                </a>
              </li>
            ))}
          </ul>
          {waits.data.length > SHOWN && (
            <p>
              <a href="#/inbox" onClick={shut}>
                All {waits.data.length} in the inbox
              </a>
            </p>
          )}
        </section>
      )}
      {runs.length > 0 && (
        <section>
          <h2>At work</h2>
          <ul>
            {runs.map(({ r, of }) => {
              const now = r.agents.filter((a) => a.status === 'running'),
                lead = now.find((a) => !a.parent) ?? now[0]
              return (
                <li key={r.run.id}>
                  <a href={href(r.run.project, 'operate', lead ? { run: r.run.id, session: lead.id } : { run: r.run.id })} onClick={shut}>
                    <span>
                      <strong>{workName(r.run)}</strong>
                      <small>
                        {of}, {lasted(r.run.created, null)}
                      </small>
                      <em>
                        {lead ? (
                          <>
                            <Trade role={lead.role} />
                            {doing(lead.did)}
                          </>
                        ) : (
                          r.now
                        )}
                      </em>
                      {now.length > 1 && <small>and {plural(now.length - 1, 'more agent')}</small>}
                      {r.met && (
                        <span className="so-far">
                          <i
                            role="img"
                            aria-label={`${r.met.n} of ${r.met.of} requirements met`}
                            style={{ '--n': r.met.n / r.met.of } as CSSProperties}
                          />
                          <small aria-hidden="true">
                            {r.met.n ? `${r.met.n} of ${r.met.of} met` : `${plural(r.met.of, 'requirement')} to meet`}
                          </small>
                        </span>
                      )}
                    </span>
                    <b>Open</b>
                  </a>
                </li>
              )
            })}
          </ul>
          <p>
            <a href="#/agents" onClick={shut}>
              Everyone and who works for whom
            </a>
          </p>
        </section>
      )}
    </>
  )
}
