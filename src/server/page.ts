import { readFileSync } from 'node:fs'
import { changeReport } from './report.ts'
import { inbox } from './inbox.ts'
import type { Deps } from './views.ts'

const esc = (x: unknown) => String(x ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const STYLE = `:root{color-scheme:light dark;--ink:#14201d;--soft:#51605b;--line:#d9e0dd;--ground:#fbfcfb;--card:#fff;--good:#17734a;--warn:#8a5a00}
@media(prefers-color-scheme:dark){:root{--ink:#eef4f1;--soft:#a3b3ad;--line:#2a3834;--ground:#0c1513;--card:#121d1a;--good:#7fdcae;--warn:#f1c45c}}
*{box-sizing:border-box}body{margin:0;background:var(--ground);color:var(--ink);font:16px/1.55 system-ui,sans-serif}main{max-width:64rem;margin:0 auto;padding:clamp(28px,6vw,72px) clamp(18px,4vw,40px)}
h1{font-size:clamp(1.9rem,4.4vw,2.9rem);line-height:1.1;letter-spacing:-.03em;margin:4px 0 14px;text-wrap:balance}h2{font-size:1.3rem;letter-spacing:-.015em;margin:52px 0 12px}p{margin:0 0 10px;max-width:66ch}.lede{font-size:1.2rem;line-height:1.5}.soft,small,figcaption{color:var(--soft)}
.pair{display:flex;gap:clamp(12px,2.6vw,28px);margin:18px 0 34px}.pair figure{margin:0;flex:1 1 0;min-width:0}.pair.tall{max-width:44rem}figcaption{margin-bottom:9px;font-size:.93rem}figcaption b{display:block;color:var(--ink)}img{display:block;width:100%;border-radius:12px;border:1px solid var(--line)}
ul{list-style:none;margin:0;padding:0}li{padding:11px 0;border-top:1px solid var(--line)}li b{font-weight:600}li small{display:block}.met::before{content:'';display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--good);margin-right:10px}.not::before{background:var(--warn)}
.doubts li{color:var(--warn)}pre{overflow:auto;padding:14px 16px;border-radius:10px;border:1px solid var(--line);background:var(--card);font:13px/1.6 ui-monospace,monospace}pre b{color:var(--warn)}footer{margin-top:64px;padding-top:16px;border-top:1px solid var(--line);color:var(--soft);font-size:.9rem}@media print{h2{break-after:avoid}.pair,li{break-inside:avoid}}`
const RISK = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' } as const
const day = (t: number) => new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })

/** A change for somebody who does not have the factory: one file with its pictures inside, no script, and what is not known said as plainly as what is. */
export async function changePage(d: Deps, p: string, id: string): Promise<{ name: string; html: string } | null> {
  const r = await changeReport(d, p, id)
  if (!r) return null
  const product = d.store.project(p)!.name,
    ask = inbox(d).find((a) => a.project === p && a.change === id),
    was = r.shown ? `Version ${r.shown.version}` : r.was ? `Version ${r.was}` : 'Before'
  const picture = (f: string | null) => {
    if (!f || !/^[\w-]+\.(jpg|png)$/.test(f)) return null
    try {
      const x = readFileSync(d.factory.dir(p, 'evidence', f))
      return { src: `data:image/${f.endsWith('png') ? 'png' : 'jpeg'};base64,${x.toString('base64')}`, tall: tall(x) }
    } catch {
      return null
    }
  }
  const pair = (title: string, before: string | null, after: string | null, says?: [string, string]) => {
    const a = picture(before),
      b = picture(after)
    return a && b
      ? `${title ? `<h3>${esc(title)}</h3>` : ''}<div class="pair${b.tall ? ' tall' : ''}"><figure><figcaption><b>${esc(was)}</b>${esc(says?.[0])}</figcaption><img src="${a.src}" alt="${esc(says?.[0] ?? `${title}, before`)}"></figure><figure><figcaption><b>With this change</b>${esc(says?.[1])}</figcaption><img src="${b.src}" alt="${esc(says?.[1] ?? `${title}, after`)}"></figure></div>`
      : ''
  }
  const x = r.shown,
    pages = (x?.round?.pages ?? []).slice(0, 6),
    first = x ? pair('', x.before.frame, x.after.frame, [x.before.says, x.after.says]) : '',
    rest =
      pages
        .filter((q) => !q.end || !first)
        .map((q) => pair(q.title, q.before, q.after))
        .join('') ||
      r.pairs
        .slice(0, 4)
        .map((q) => pair(q.title, q.before, q.after))
        .join('')
  const doubts = [...(ask?.doubts ?? []), ...(r.gaps.length ? ['No test used the lines shown below.'] : [])],
    areas = r.risk?.areas.filter((a) => a.tried !== null) ?? [],
    lines = areas.reduce((n, a) => n + a.lines, 0),
    tried = areas.reduce((n, a) => n + a.tried!, 0)
  const state =
    r.version !== null
      ? `Live in version ${r.version}`
      : r.status === 'held'
        ? 'Waiting for a decision'
        : r.status === 'declined'
          ? 'Not released'
          : 'In work'
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="content-security-policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(r.title)}</title><style>${STYLE}</style></head><body><main>
<p class="soft">${esc(product)}</p><h1>${esc(r.title)}</h1><p class="lede">${esc(x?.says ?? r.request)}</p><p class="soft">${esc(state)}. Asked for on ${esc(day(r.asked))}.${r.risk ? ` ${RISK[r.risk.level]}: the tests used ${tried} of its ${lines} lines of code.` : ''}</p>
${first}${
    doubts.length
      ? `<h2>What is not settled</h2><ul class="doubts">${doubts.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>${r.gaps
          .map(
            (g) =>
              `<p class="soft">${esc(g.file)}</p><pre>${g.lines
                .map((l) => {
                  const t = `${String(l.n).padStart(5)}  ${esc(l.text)}`
                  return l.dark ? `<b>${t}</b>` : t
                })
                .join('\n')}</pre>`,
          )
          .join('')}`
      : ''
  }
<h2>What it has to do</h2><ul>${r.promises.map((c) => `<li><span class="met${c.state === 'proven' ? '' : ' not'}"></span>${esc(c.title)}<small>${c.state === 'proven' ? 'Met, by a test whose writer did not see the code' : 'Not tested on this version yet'}${r.firsts.some((f) => f.claim === c.id && !f.already) ? `. The same test fails on version ${esc(r.was)}` : ''}</small></li>`).join('') || '<li>Nothing new was required of it.</li>'}</ul>${r.kept ? `<p class="soft">${r.kept} earlier ${r.kept === 1 ? 'requirement was' : 'requirements were'} tried again with it, and met.</p>` : ''}
${rest ? `<h2>${x?.round?.looked ? `${pages.length} of ${x.round.looked} pages differ from before` : 'Before and after'}</h2>${rest}` : ''}
${r.decisions.length ? `<h2>Decided along the way</h2><ul>${r.decisions.map((c) => `<li><b>${esc(c.title)}</b><small>${esc(c.choice)} ${esc(c.reason)}</small></li>`).join('')}</ul>` : ''}
${r.talk.length ? `<h2>Asked about it</h2><ul>${r.talk.map((t) => `<li><b>${t.by === 'owner' ? 'Question' : 'Reviewer'}</b><small>${esc(t.text)}</small></li>`).join('')}</ul>` : ''}
<footer>Written by Factory from its record on ${esc(day(Date.now()))}${r.commits[0] ? `, commit ${esc(r.commits[0].slice(0, 10))}` : ''}.</footer></main></body></html>`
  return {
    name: `${
      r.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'change'
    }.html`,
    html,
  }
}
/** Whether a JPEG is taller than it is wide, read from its frame header. */
function tall(x: Buffer): boolean {
  for (let i = 2; i + 9 < x.length && x[i] === 0xff;) {
    const m = x[i + 1]!
    if (m >= 0xc0 && m <= 0xc3) return x.readUInt16BE(i + 5) > x.readUInt16BE(i + 7)
    i += 2 + x.readUInt16BE(i + 2)
  }
  return false
}
