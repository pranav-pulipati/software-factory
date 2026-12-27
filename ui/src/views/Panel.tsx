import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ui.tsx'

/** A native dialog, so focus is trapped and Escape closes it. It hangs under the page itself: inside other glass, its own would not blur what is behind it. */
export function Modal({ label, className, close, children }: { label: string; className: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    const before = document.activeElement as HTMLElement | null
    if (!d.open) d.showModal()
    return () => {
      d.close()
      before?.focus?.()
    }
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-body">{children}</div>
    </dialog>,
    document.body,
  )
}
export const Close = ({ close, label }: { close: () => void; label: string }) => (
  <button className="icon-button" onClick={close} aria-label={label} title={`${label} (Esc)`}>
    <Icon name="close" />
  </button>
)
