# Engineering standards

- TypeScript that Node runs directly (erasable syntax only), checked with `tsc --noEmit`. No server build step.
- Formatted with Prettier (`npm run format`); `npm run check` refuses anything else. A part of `src/factory` has fewer than 800 lines.
- A runtime dependency must replace something hard. Each one is listed in ADR-0002.
- Deterministic tools first; use a model only where judgement is needed.
- Agent output crosses into the system only through a JSON schema plus a semantic validator.
- No mocked success. A capability is "done" only when [STATUS.md](STATUS.md) points to the execution that shows it.
- Tests use real SQLite, git and sandboxes. Only the model provider is scripted, through the same interface.

## Gates (each must pass by itself; there is no averaged score)
| Gate | Evidence | Mandatory |
|---|---|---|
| Correctness | every claim proven on the release commit | yes |
| Build and project tests | exit codes | yes |
| Security | secret scan, dependency audit, reviewer: no open high or critical | yes |
| Accessibility | axe: no serious or critical | products with a UI |
| Operability | starts, answers its health check, keeps data across a restart | web and service |
| Design fidelity | reviewer with screenshots: no open blocking finding | products with a UI |

A gate that did not run is shown as "not evaluated", never as passed.
