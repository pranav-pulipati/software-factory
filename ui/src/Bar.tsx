import type { ReactNode } from 'react'
import { useStore } from './store.ts'
import { href } from './router.ts'
import type { ViewName } from './router.ts'
import { Icon } from './ui.tsx'
import { step, useSteps } from './steps.ts'
import { standing } from './standing.tsx'
import { Small } from './views/Home.tsx'
import { toggleSide, useSide } from './room.tsx'

/** The left end of the toolbar, the same on every page: the sidebar, the way back and on, and where you are. */
export function Where({ children }: { children?: ReactNode }) {
  const { back, on } = useSteps(),
    side = useSide()
  return (
    <div className="where">
      <button
        className="icon-button"
        onClick={toggleSide}
        aria-pressed={side}
        aria-label={side ? 'Hide the sidebar' : 'Show the sidebar'}
        title={`${side ? 'Hide' : 'Show'} the sidebar ([)`}
      >
        <Icon name="sidebar" />
      </button>
      <span className="to-and-fro">
        <button className="icon-button" disabled={!back} onClick={() => step(-1)} aria-label="Back" title="Back (Alt ←)">
          <Icon name="back" />
        </button>
        <button className="icon-button" disabled={!on} onClick={() => step(1)} aria-label="Forward" title="Forward (Alt →)">
          <Icon name="chevron" />
        </button>
      </span>
      {children}
    </div>
  )
}

/** The name of a product opens all the others, each as it looks, on the page you are on. */
export function Switcher({ id, view }: { id: string; view: ViewName }) {
  const { state } = useStore(),
    all = (state?.projects ?? []).filter((c) => !c.project.archived || c.project.id === id)
  return (
    <>
      <button className="icon-button switch" popoverTarget="switcher" aria-label="Go to another product" title="Go to another product">
        <Icon name="chevron" />
      </button>
      <nav id="switcher" popover="auto" className="switcher" aria-label="Go to another product">
        {all.map((c) => (
          <a
            key={c.project.id}
            href={href(c.project.id, view === 'design' || view === 'changes' ? 'product' : view)}
            aria-current={c.project.id === id ? 'true' : undefined}
            onClick={() => document.getElementById('switcher')?.hidePopover()}
          >
            <Small card={c} />
            <b>{c.project.name}</b>
            <small>{standing(c).word}</small>
          </a>
        ))}
      </nav>
    </>
  )
}
