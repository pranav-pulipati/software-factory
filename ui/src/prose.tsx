import type { ReactNode } from 'react'
import { typographic } from './sentences.ts'

/** Bold and code inside a line. */
const inline = (t: string): ReactNode =>
  t
    .split(/(\*\*.+?\*\*|`[^`]+`)/)
    .map((x, i) =>
      x.startsWith('**') && x.length > 4 ? (
        <strong key={i}>{typographic(x.slice(2, -2))}</strong>
      ) : x.startsWith('`') && x.length > 2 ? (
        <code key={i}>{x.slice(1, -1)}</code>
      ) : (
        typographic(x)
      ),
    )
/** What an agent wrote, set the way it was meant: headings, paragraphs and lists. Everything else stays plain words. */
export function Prose({ text }: { text: string }) {
  const out: ReactNode[] = []
  const blocks: string[] = []
  let list: ReactNode[] = [],
    para: string[] = []
  const flush = () => {
    if (para.length) {
      const t = para.join(' '),
        head = /^\*\*[^*]+\*\*:?$/.test(t)
      out.push(head ? <h4 key={out.length}>{t.replace(/\*\*|:$/g, '')}</h4> : <p key={out.length}>{inline(t)}</p>)
      para = []
    }
    if (list.length) {
      out.push(<ul key={out.length}>{list}</ul>)
      list = []
    }
  }
  const body = text.replace(/```\w*\n([\s\S]*?)(?:```|$)/g, (_, c: string) => {
    blocks.push(c.trimEnd())
    return `\n\u0000${blocks.length - 1}\n`
  })
  for (const line of body.split('\n')) {
    const t = line.trim(),
      item = /^(?:[-*]|\d+\.)\s+(.*)/.exec(t),
      head = /^#+\s+(.*)/.exec(t),
      block = /^\u0000(\d+)$/.exec(t)
    if (block) {
      flush()
      out.push(
        <pre key={out.length} tabIndex={0}>
          {blocks[Number(block[1])]}
        </pre>,
      )
    } else if (!t) flush()
    else if (head) {
      flush()
      out.push(<h4 key={out.length}>{inline(head[1]!)}</h4>)
    } else if (item) {
      if (para.length) flush()
      list.push(<li key={list.length}>{inline(item[1]!)}</li>)
    } else {
      if (list.length) flush()
      para.push(t)
    }
  }
  flush()
  return <div className="prose">{out}</div>
}
