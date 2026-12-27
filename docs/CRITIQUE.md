# Critical assessment of the charter

Written before the architecture. It records what I kept, changed and rejected.

## What the charter gets right
- Evidence over assertions. Published work agrees: agents asked to judge their own output approve it, and a separate sceptical evaluator is easier to tune than a self-critical builder ([Anthropic, 2026](https://www.anthropic.com/engineering/harness-design-long-running-apps)).
- Ephemeral agents with durable state. Agents are the least reliable component, so nothing may live only inside one.
- QA and security with a real veto.

## Contradictions, and how they are settled
| Tension | Decision |
|---|---|
| "An organisation of specialists" vs "avoid agent proliferation" | Roles are prompts plus permissions, not processes. Two agents sharing a task succeed about 30% less often than one doing it alone ([CooperBench](https://arxiv.org/html/2601.13295v1)). The default is one builder at a time; parallel work needs disjoint file ownership. |
| "Discovery is mandatory" vs "no approval bottlenecks" | Discovery always runs. Every question carries a recommended answer, so the owner can accept all of them in one action. |
| "Quality before cost" vs finite plan limits | Quality gates never relax. Limits make work wait, not get worse: the engine parks and resumes. |
| "Knowledge graph must reflect reality" vs graphs drifting | The graph is written only by the workflow, and proof is bound to a git commit. Nobody maintains it by hand. |
| "Independent QA" vs builders reading the tests | Acceptance checks live outside the builder's workspace. It sees observed behaviour, never the check source. |

## What was missing
1. **What stops the evaluator being wrong?** The charter lets QA reject work but gives no remedy for a bad check. A referee role classifies a failure as product defect or check defect. It cannot pass a claim; it can only send the check back to be rewritten and executed again.
2. **Vacuous tests.** A check that cannot fail proves nothing. Every check is first run against a *null product* (blank page, empty output, always 200) and must fail there.
3. **Proof expiry.** "Verified" has no meaning without "at which commit". Proof goes stale when the code it depends on changes.
4. **Where credentials live in relation to code execution.** See ADR-0004. This matters more than any prompt-injection filter.
5. **Provider terms and capacity.** Driving Claude Code with the owner's own login is ordinary individual use. Distributing this to others means API keys ([terms](https://code.claude.com/docs/en/legal-and-compliance)).

## Main risks
- **Specification error.** A perfectly verified wrong product. Mitigation: plain-language claims the owner can read, and a prototype before the build.
- **Correlated blindness.** Builder, QA and referee may share a model and its blind spots. Mitigation: black-box execution, deterministic checks (axe, audit, secret scan), and later cross-provider QA.
- **Breadth claims.** "Any software category" cannot be verified on one laptop. The factory verifies web apps, services and command-line programs. For anything else it must say so.
- **Shared kernel.** bubblewrap is not a microVM. Acceptable for one owner's own projects; not for hosting strangers.

## Where this can be meaningfully different
Not "more agents". The bet is that the unit of work becomes a **claim with proof**, not a file or a chat message. The owner reads what the product does and sees which statements are proven, stale, refuted or unproven. Everything else (tests, agents, code) hangs off that.
