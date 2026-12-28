import { Close, Modal } from './Panel.tsx'

const ALL: [string, [string, string[]][]][] = [
  [
    'Go to',
    [
      ['Products', ['P']],
      ['Inbox', ['I']],
      ['Agents', ['A']],
      ['Timeline', ['T']],
      ['Process', ['H']],
      ['A page of the open product', ['1', '8']],
    ],
  ],
  [
    'Move',
    [
      ['Search for anything', ['Ctrl', 'K']],
      ['Back', ['Alt', '←']],
      ['Forward', ['Alt', '→']],
      ['Next or previous requirement', ['J', 'K']],
      ['Hide or show the sidebar', ['[']],
    ],
  ],
  [
    'Do',
    [
      ['Make something new', ['N']],
      ['Close what is open', ['Esc']],
      ['See these keys', ['?']],
    ],
  ],
]
/** Every key there is, on one sheet. */
export const Keys = ({ close }: { close: () => void }) => (
  <Modal label="Keyboard shortcuts" className="keys-sheet" close={close}>
    <header>
      <h2>Keyboard shortcuts</h2>
      <Close close={close} label="Close" />
    </header>
    <div>
      {ALL.map(([title, keys]) => (
        <section key={title}>
          <h3>{title}</h3>
          <dl>
            {keys.map(([what, k]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>
                  {k.map((x, i) => (
                    <span key={x}>
                      {i > 0 && k[0] === '1' ? <i>to</i> : null}
                      <kbd>{x}</kbd>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  </Modal>
)
