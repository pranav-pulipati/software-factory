import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../kernel/store.ts'
import {
  answers,
  type Blueprint,
  type BriefData,
  type DecisionSpec,
  type FindingData,
  type Gate,
  type IssueData,
  type ReleaseData,
  type TaskData,
} from '../kernel/types.ts'
import type { Repo } from './git.ts'
import { HARNESS_GUIDE } from './roles.ts'

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')

/** Documents kept in the product's own repository, generated from the authoritative state. */
export function productDocs(s: Store, p: string, b: Blueprint): Record<string, string> {
  const brief = s.node<BriefData>(p, 'brief')?.data,
    findings = s.nodes<FindingData>(p, 'finding'),
    decisions = s.nodes<DecisionSpec>(p, 'decision').filter((d) => d.status === 'made')
  const r = b.runtime,
    cmd = (x: string) => x || '(nothing to do)'
  return {
    'docs/PRODUCT.md': `# ${b.name}\n\n${b.summary}\n\n**For:** ${b.users}\n${brief ? `\n## Problem\n${brief.problem}\n\n## Success\n${brief.success.map((x) => `- ${x}`).join('\n')}\n\n## Assumed at the start\nWhat has changed since is under "What it does".\n\n${brief.assumptions.map((x) => `- ${x}`).join('\n') || '- None'}\n` : ''}\n## What it does\n${b.capabilities.map((c) => `\n### ${c.title}\n${c.summary}\n\n${c.claims.map((x) => `- ${x.statement} \`${x.id}\``).join('\n')}`).join('\n')}\n\n## Out of scope\n${b.outOfScope.map((x) => `- ${x}`).join('\n') || '- Nothing stated'}\n\n## Known risks\n${b.risks.map((x) => `- ${x}`).join('\n') || '- None recorded'}\n${findings.length ? `\n## Research\n${findings.map((f) => `- [${f.title}](${f.data.url}): ${f.data.insight}`).join('\n')}\n` : ''}`,
    'docs/ARCHITECTURE.md': `# Architecture\n\n${b.stack}\n\n## Contract\n\n${b.contract}\n\n## Decisions\n${decisions.map((d) => `\n### ${d.data.title || d.title}\n${d.data.choice}\n\n*Why:* ${d.data.reason}${d.data.alternatives ? `\n\n*Alternatives:* ${d.data.alternatives}` : ''}`).join('\n') || '\nNone recorded.'}\n`,
    'docs/RUNBOOK.md': `# Runbook\n\n| Step | Command |\n|---|---|\n| Install | \`${cell(cmd(r.install))}\` |\n| Build | \`${cell(cmd(r.build))}\` |\n| Test | \`${cell(r.test)}\` |\n| Start | \`${cell(r.start)}\` |\n\n${r.surface === 'cli' ? 'Arguments are appended to the start command.' : `The product listens on \`127.0.0.1:$PORT\` and answers \`GET ${r.health}\` with 2xx when it is ready. It stops on SIGTERM.`}\n\nAll persistent data is in \`$DATA_DIR\`. To back up, stop the product and copy that directory. To restore, stop it, replace the directory and start again.\n\nExample:\n\n\`\`\`sh\n${[r.install, r.build].filter(Boolean).join('\n')}\nmkdir -p ./data\nPORT=8080 DATA_DIR=./data ${r.start}\n\`\`\`\n`,
  }
}

/** A container recipe, so that the product can run on another machine. It repeats the verified commands; the image itself is not verified here. */
export function containerRecipe(b: Blueprint, files: string[]): Record<string, string> {
  const r = b.runtime
  if (r.surface === 'library') return {}
  const has = (f: string) => files.includes(f),
    all = `${r.install} ${r.build} ${r.start}`
  const base = has('Cargo.toml')
    ? 'docker.io/library/rust:1-slim'
    : has('go.mod')
      ? 'docker.io/library/golang:1'
      : has('package.json') || /\bnode\b|\bnpm\b/.test(all)
        ? 'docker.io/library/node:26-slim'
        : /\bpython3?\b|\buv\b/.test(all)
          ? 'docker.io/library/python:3-slim'
          : 'docker.io/library/debian:stable-slim'
  const run = [r.install, r.build]
      .filter((x) => x.trim() && x.trim() !== 'true')
      .map((x) => `RUN ${x.replace(/\s*\n\s*/g, ' && ')}\n`)
      .join(''),
    serves = answers(r.surface)
  return {
    'deploy/Containerfile': `FROM ${base}\nWORKDIR /app\nCOPY . .\n${run}RUN mkdir -p /data && chown 1000:1000 /data\nUSER 1000:1000\nENV DATA_DIR=/data${serves ? ' PORT=8080' : ''}\nVOLUME /data\n${serves ? `CMD ["/bin/sh", "-c", ${JSON.stringify(`exec ${r.start}`)}]` : `ENTRYPOINT ["/bin/sh", "-c", ${JSON.stringify(`exec ${r.start} "$@"`)}, "--"]`}\n`,
    'deploy/Containerfile.containerignore': '.git\n',
    'deploy/README.md': `# Run ${b.name} on another machine\n\n\`\`\`sh\ngit clone ../repository.bundle product\npodman build -f Containerfile -t ${
      b.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'product'
    } product\n${
      serves
        ? `podman run --network=host -e PORT=8080 -v product-data:/data ${
            b.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') || 'product'
          }`
        : `podman run --rm -i ${
            b.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') || 'product'
          } --help`
    }\n\`\`\`\n\n${serves ? `It listens on 127.0.0.1 only, on purpose: put a reverse proxy with HTTPS and sign-in, such as Caddy, in front of it before others can reach it. Health is at \`${r.health}\`. Back up the \`product-data\` volume; everything it keeps is there.\n\n` : ''}Docker accepts the same commands. The checks in \`../checks\` ran against the factory's sandbox, not against this image, whose base brings its own versions of the language and system libraries.\n`,
  }
}

/** A folder that is complete without the factory: git history, documents, evidence and the checks themselves. */
export async function writeHandover(s: Store, p: string, repo: Repo, home: string, sha: string, gates: Gate[]) {
  const out = join(home, 'handover')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(join(out, 'checks'), { recursive: true })
  mkdirSync(join(out, 'evidence'), { recursive: true })
  await repo.bundle(join(out, 'repository.bundle'))
  const plan = s.node<Blueprint>(p, 'blueprint')?.data
  if (plan)
    for (const [f, text] of Object.entries(containerRecipe(plan, await repo.files(sha)))) {
      mkdirSync(join(out, f, '..'), { recursive: true })
      writeFileSync(join(out, f), text)
    }
  const map = s.productMap(p),
    rows: string[] = []
  for (const cap of map.capabilities)
    for (const c of cap.claims) {
      const check = s.node<any>(p, `check:${c.id}`),
        tasks = s
          .into(p, c.id, 'implements')
          .map((t) => s.node<TaskData>(p, t))
          .filter((t) => t?.status === 'done')
      if (check) writeFileSync(join(out, 'checks', `${c.id}.mjs`), check.data.source)
      for (const a of c.evidence?.artifacts ?? [])
        if (existsSync(join(home, 'evidence', a))) cpSync(join(home, 'evidence', a), join(out, 'evidence', `${c.id}.png`))
      rows.push(
        `| ${cell(c.title)} | ${c.state} | \`${c.evidence?.commit.slice(0, 10) ?? '-'}\` | ${check?.data.hash ?? '-'} | ${tasks.map((t) => t!.id).join(', ') || '-'} |`,
      )
    }
  const issues = s.nodes<IssueData>(p, 'issue'),
    releases = s.nodes<ReleaseData>(p, 'release'),
    incidents = s.nodes(p, 'incident')
  writeFileSync(
    join(out, 'VERIFICATION.md'),
    `# Verification of ${sha.slice(0, 10)}\n\nEach claim was tried against a clean build of this commit, in an isolated environment, by a check its builder never saw.\n\n| Claim | State | Commit | Check | Built by task |\n|---|---|---|---|---|\n${rows.join('\n')}\n\n## Gates\n${gates.map((g) => `- **${g.id}**: ${g.state}. ${g.detail}`).join('\n')}\n\n## Review findings\n${issues.map((i) => `- ${i.status}, ${i.data.severity}, ${i.data.source}: ${i.title}`).join('\n') || 'None.'}\n\n## Not covered\nReal-user testing, load testing, and behaviour on other operating systems or browsers were not evaluated.\n`,
  )
  writeFileSync(
    join(out, 'README.md'),
    `# Handover\n\n- \`repository.bundle\`: full source and history. \`git clone repository.bundle product\`. Product, architecture and runbook documents are in \`docs/\`.\n- \`VERIFICATION.md\`: what was proven, at which commit, and what was not covered.\n- \`checks/\`: the acceptance checks. The interface they use is below.\n- \`evidence/\`: a screenshot for each claim that has one.\n- \`state.json\`: requirements, tasks, decisions, evidence and releases as data.\n${releases.length ? `\nReleases: ${releases.map((r) => `v${r.data.version} (${r.data.commit.slice(0, 10)}, ${r.status})`).join(', ')}. Incidents: ${incidents.length}.\n` : ''}\n${HARNESS_GUIDE}\n`,
  )
  writeFileSync(
    join(out, 'state.json'),
    JSON.stringify({ project: s.project(p), nodes: s.nodes(p), edges: s.edges(p), evidence: s.evidenceFor(p, undefined, 10000) }, null, 1),
  )
  const sbom = join(home, 'evidence', `sbom-${s.latestEvidence(p, 'gate', 'audit')?.commit.slice(0, 12)}.json`)
  if (existsSync(sbom)) cpSync(sbom, join(out, 'sbom.cyclonedx.json'))
}
