# Roadmap

Ordered by dependency and by how much risk each step removes. A milestone is finished when its acceptance test runs, not when its code exists.

## The whole life of a product
The factory is responsible for a product from the first idea to its last change. Writing code is one stage of that. Every stage hands on the same things: promises, decisions with their reasons, and evidence. A new stage or specialist is a role, a contract for its result (`factory/contracts.ts`) and a step in the engine; it needs no other stage to change.

| Stage | Today | Missing |
|---|---|---|
| Discovery | Interview with questions, a brief | Weighing several product ideas against each other |
| Research | Optional web research with sources | Existing products tried out, not only read about |
| Requirements | Promises and a contract, approved by the owner | Finding out which promises nobody thought of |
| UX research | Nothing | Tasks walked through by agents that play different users, on the prototype, before anything is built; then with real people |
| Design and prototype | A working prototype, editable, with versions and approval | Several directions to choose from |
| Architecture | Blueprint with decisions and risks | Trying two designs where the choice is expensive to undo |
| Engineering | One owner for each piece of work, helpers beside it, tasks side by side | Large repositories over weeks: not tried |
| QA | Hidden checks, made-up cases, planted faults, exams for whoever writes checks | Load over long times |
| Security | Scans, audits, a reviewer | A second opinion from another maker's model |
| Release and deployment | Local releases, rollback, a server of the owner | Staging; cloud targets |
| Operation | Health, restarts, incidents, logs | Goals for reliability, alerts away from this computer |
| Evolution | Changes the owner asks for, open findings, problems reported | The factory proposing what to improve, from how the product is used and what fails |

## M1 Foundation (built)
Event store, claim graph, durable engine, sandbox, agent adapters, delivery pipeline, local releases, control centre.

## M2 Reality (next)
The largest unknown is what real agents do inside this machinery.
- Build three real products: a web app, a service and a command-line tool. **Accept:** each is released with every claim proven, and one real change request succeeds on each.
- Measure attempts per task, referee verdicts, cost and time. Tune prompts and limits from that record only.
- Planted faults (built): **Accept:** at least 80% of the faults a user could notice are caught on every real product.

## M3 Evaluation lab
Needs M2's record as its baseline.
- A fixed set of small products with known-good checks, run across models, prompts and routing.
- **Accept:** a routing change can be adopted or rejected from a report with success rate, cost and variance.

## M4 Capabilities
- Built: MCP servers and guides per role; hosts and secrets for releases; audits for PyPI, crates.io and Go.
- Next: secrets injected by the proxy, so that the product never holds them; encrypted storage.

## M5 Deeper engineering
- Built: existing repositories, branches, pull requests with their checks, review with comments, problems linked to code.
- Next: answer a failing check on a pull request by itself; other hosts than GitHub.
- Built: pointing at an element in the live product and asking for a change. Next: tracing it to its design and code before the agent starts.

## M6 Beyond this machine
- Remote release targets behind the existing release interface, with staging, and approval for anything that costs money.
- MicroVM sandboxes for remote execution. OpenTelemetry export, SLOs and alerts.

## M7 More kinds of software
Each kind needs a harness before the planner may offer it: Android (emulator), desktop (virtual display), ML (dataset and metric claims), embedded (simulator).

## M8 More people
Roles and shared projects. Every event and approval already records who acted.
