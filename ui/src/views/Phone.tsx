import { useState } from 'react'
import type { Nearby } from '../../../src/kernel/types.ts'
import { api } from '../api.ts'
import { qr } from '../qr.ts'
import { ActionError, Problem, useAction, useLoad } from '../ui.tsx'
import { Close, Modal } from './Panel.tsx'

/** Dark squares as one path, with the empty border that a camera needs. */
function Code({ text }: { text: string }) {
  const rows = qr(text),
    size = rows.length + 8
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Code for ${text}`} shapeRendering="crispEdges">
      <path d={rows.map((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('')} />
    </svg>
  )
}

/** The live product on the owner's own phone, over their own network. Off until they say so. */
export function Phone({ id, name, close }: { id: string; name: string; close: () => void }) {
  const { data, error, reload } = useLoad<Nearby>(`/projects/${id}/nearby`),
    act = useAction(),
    [copied, setCopied] = useState(false)
  const turn = (on: boolean) =>
    void act.act(async () => {
      await api('PUT', `/projects/${id}/nearby`, { on })
      reload()
    })
  const way = data?.on && data.url && !data.refused ? data.url : null
  return (
    <Modal label="On your phone" className="phone" close={close}>
      <Close close={close} label="Close" />
      {error && <Problem error={error} retry={reload} />}
      {data && !data.on && (
        <>
          <h2>Open it on your phone</h2>
          <p>
            Every phone and computer on your network can then use {name}. It is not encrypted on the way, so do this at home, not in a café.
            Away from this network it closes by itself.
          </p>
          <button className="primary" disabled={act.busy} onClick={() => turn(true)}>
            {act.busy ? 'Opening' : 'Open to my network'}
          </button>
        </>
      )}
      {data?.on && (
        <>
          {way && <Code text={way} />}
          <h2>
            {way ? 'Point your camera at it' : data.url ? `${name} turns phones away` : `Closed while you are away from ${data.network}`}
          </h2>
          {way && <p className="address">{way}</p>}
          {data.refused && (
            <p>
              It answers only on this computer, which protects it. To use it on a phone, ask for this change: let devices on my home network
              open it.
            </p>
          )}
          {!data.url && <p>It opens again when this computer is back on that network.</p>}
          {way && data.firewall && (
            <div className="obstacle">
              <p>Your firewall still keeps phones out. This lets them in until you restart:</p>
              <div className="command">
                <code>
                  {data.firewall.split(' ').map((word, i) => (
                    <span key={i}>{word} </span>
                  ))}
                </code>
                <button onClick={() => void navigator.clipboard.writeText(data.firewall!).then(() => setCopied(true))}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}
          {way && !data.firewall && <p className="muted">Your phone has to be on {data.network}.</p>}
          <button className="quiet" disabled={act.busy} onClick={() => turn(false)}>
            Close it to my network
          </button>
        </>
      )}
      <ActionError error={act.error} />
    </Modal>
  )
}
