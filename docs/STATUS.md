# Status

Last updated 2026-12-28. Everything below the first section is the record of how it got here, oldest first, and older numbers there are overtaken by newer ones. The words mean exactly this:

- **Verified**: executed end to end, with real models where models matter.
- **Mechanism verified**: the real code path runs in `npm test`, but with a scripted model provider. The machinery is proven; the quality of what real agents produce through it is not.
- **Partial**: some of it works; the gap is stated.
- **Planned**: not built.

## Where it stands on 27 December

**Against plain Claude Code with the same model (Opus 5.6)**, measured in [BENCHMARKS](BENCHMARKS.md), where the plan, the requests and every loss are too:

| Work | Quality | Time | Cost, as a subscription counts it | Cost at the API rate |
|---|---|---|---|---|
| Twelve short requests to one app, drawn at random, not seen before, one run a side | **Ptah better**: 1 high and 6 low faults of its own, against 13 medium and 11 low | 44% more | 27% more | more than that |
| Four fixes in Hono, judged by its maintainers' tests, two runs a side | equal: neither failed any test | 12% more | 15% more | 41% more |
| Six more fixes in Hono, one run a side; two of Ptah's first runs gave up and were repeated | **Ptah worse**: 5 failed tests on each side in the end, and two first runs lost | up to seven times as much | 38 to 357% more | more than that |
| Hidden faults in eight of those ten Hono fixes, a blind hunt by a sealed plan | **Ptah worse**: 1.5 high, 5 medium, 9 low against 0, 4.5 and 7 | | | |
| Three fixes in Fastify, never seen, one run a side, with the reader of ADR-0035 | **Ptah a little better**: 3 low faults, none of which had worked before, against 4 low, 2 of which had; no failed test on either side | 3.1 times as much | 2.3 times as much | more than that |
| Fastify, the last three changes | equal | level | 20 to 31% more | more than that |

So: fewer faults where a request says little and leaves much to think of, a worse result on expert fixes in a library that are spelled out, and never cheaper. What was built against that (ADR-0035: the reader runs the old version beside the new one, `test/beside.test.ts` with a scripted model) found 6 of 10 such breaks that the reader before it had missed, all in earlier versions of Ptah's own work. Finished changes with it were mixed in Hono (6 faults against 8.5 of plain Opus, but 3 breaks against 2) and slightly better in Fastify after one more correction; both samples are small, and the price is more than double. In all comparisons the judges and the builders are the same model, and the makers of Ptah set them up.

**What works with real models**: a product from an idea to running (four of them), changes to them, taking in a repository somebody else wrote (Commander, Fastify, Hono) and changing it on a branch, an incident noticed and repaired, and work from the issues and pull requests of a real GitHub repository (a small private one made for this, one person, one afternoon).

**What works with scripted agents only**: `ptah mcp`, standing orders, trying a change on a copy of the product's data.

**What nobody has shown**: weeks of use on one large repository; a team, since there is one owner and no accounts for others; a comparison with Orca or other agent managers; that learned notes make work better; that anybody but its makers likes it. The last independent reviewer, asked whether they would switch from their editor and agent, said no (27 December, 00:10), and would use it beside them.

## Real products

Built by the factory with real models. Cost is what the same usage would cost through the API.

| Product | Kind | Result | Time | Cost |
|---|---|---|---|---|
| tally, summarises CSV files | command line | Live. 19 of 19 claims held on the first attempt. Its numbers matched an independent calculation on 5,000 awkward rows | 23 min | $2.36 |
| Bench Notebook, records and ranks model benchmarks | web | Live. 23 of 23 claims held on the first attempt. The design review then stopped the release for two faults on phone screens that no claim covered; one round of fixes. One message from the operator, because a fault in the factory's own accessibility tool was reported as a fault of the product | 32 min | $9.53 |
| Holdfast Queue, a durable job queue | service and command line | Live, version 3 after two follow-ups, 69 of 69 claims proven. The first version had 31, two of them added by the fault test. Attacked from outside with 12 forced kills under 64 clients: 0 of 58,132 confirmed jobs lost, no job held twice; 56 of 56 other attacks held | about 28 min | $4.07 to release, $5.10 with the fault test |
| Household Ledger, shared expenses for people who live together | web, several people with sign-in | Live. All 35 claims held on the first complete version; the 11 refusals were faults of the checks (seven of them one user name that was a letter too short), which the referee said and QA corrected. Its own security review found that password guesses were not slowed down; that was fixed before release. 19 kinds of page examined for accessibility behind the sign-in, none with a finding | about 76 min | $21.04 |

### A change to a live product
Bench Notebook got a "Copy as Markdown" button and fixes for its two open security findings in one change. It went live as version 2 with 29 of 29 claims proven, including six new ones. The security reviewer said for each old finding that it is gone; a request with a foreign Host header was then also tried by hand and refused. The design reviewer said two lesser chart findings are still there, and they stay open. $3.45.

### A repository somebody else wrote
[Commander.js](https://github.com/tj/commander.js), 221 files, was brought in from an ordinary shallow clone. The factory read it, wrote 15 claims and proved all of them in 6 minutes for $1.65. Two of its own checks were wrong at first; the referee said so and they were corrected, not the library.

It was then asked for a feature the library does not have: marking an option as deprecated, with a warning, help text, types and a README section. A branch with one commit arrived 5 minutes later for $1.78. Judged outside the factory on a fresh clone: the 1,430 tests the library had still pass, with 31 new ones, and so do its own type checks, linter and formatter. Five cases tried by hand behaved as asked. It was not offered to the library's maintainers.

### Checks that got better by themselves
On Bench Notebook, 11 of 16 planted faults were noticed. The referee judged that three of the five others change nothing a user could see. The factory then improved one check, added one claim for a promise nothing covered, and proved both. 13 of the 13 visible faults are now caught.

### Compared with plain Claude Code
The idea for tally, word for word, was also given to Claude Code alone, and all three results were judged by one script written from the idea: 16 points such as correct numbers on awkward input, refusal of seven kinds of broken input, and a 100 MB file.

| | Points | Time | Cost | Peak memory on 100 MB |
|---|---|---|---|---|
| Ptah | 16 of 16 | 23 min | $2.36 | 154 MB |
| Claude Code, Sonnet | 16 of 16 | 4 min | $0.54 | 44 MB |
| Claude Code, Opus | 16 of 16 | 10 min | $1.66 | 120 MB |

**For a small tool that is described well, the factory gave no better product and took longer.** What it adds there is the evidence, the release and the upkeep, not a better first version. One idea, one run each: this says nothing yet about larger products or about changes made months later.

The same was done with a harder product, the job queue, with the owner's answers included in what Claude Code was given. The attacks were written before either plain build finished.

| | Confirmed jobs lost in 12 kills | Other attacks | Full cycles a second | Time | Cost |
|---|---|---|---|---|---|
| Ptah | 0 of 58,132 | 56 of 56 | 2,239 and 2,322 | about 28 min | $4.07 |
| Claude Code, Opus | 0 of 60,140 | 57 of 57 | 1,657 and 1,984 | 15 min | $3.25 |

**Again no difference in correctness, and Claude Code alone was cheaper and faster.** The Sonnet build was cut off by a usage limit and is not a result.

Then both were asked for the same follow-up: pausing, a lease limit for each queue and cancelling, on data written by the first version. The checks for it were again written before either was started.

| | Follow-up checks | First attacks repeated | Confirmed jobs lost in 12 kills | Time | Cost |
|---|---|---|---|---|---|
| Ptah | 50 of 50 | 56 of 56 | 0 of 35,582 | 17 min 27 s | $4.90 |
| Claude Code, Opus | 50 of 50 | 57 of 57 | 0 of 64,115 | 4 min 22 s | $1.51 |

**The factory lost this one clearly on time and cost.** 156 s went into rewriting the whole plan, 77 s into waiting for a free session and about 400 s into replacing three hidden checks that were wrong in their own setup. (One minute of the 17 was a restart of the server by hand.) All three causes were changed, and a second follow-up measured the effect: adding up to 1,000 jobs in one all-or-nothing request, jobs that expire, and changing a priority, again on existing data and with checks written first.

| | Its checks | Checks of the first follow-up | Confirmed jobs in 12 kills under full load | Time | Cost |
|---|---|---|---|---|---|
| Ptah | 43 of 43 | 50 of 50 | 67,788, 0 lost, p99 58 ms | 14 min 50 s | $3.67 |
| Claude Code, Opus | 43 of 43 | 50 of 50 | 35,233, 0 lost, p99 98 ms | 7 min 43 s | $2.46 |

**Better than before, and still a loss on time and cost.** No hidden check was wrong this time (three before), and trying all 69 promises took 62 s instead of 232 s. What the factory's queue has over the other is throughput: about twice as much under the same load. The time leaves out the provider's limit, which stopped both, and 7 min 45 s that a fault in the factory cost: the result of a long check was cut off on its way out of the sandbox, and the whole verification was thrown away, twice. Fixed; `test/verify.test.ts` now sends a long one.

The third comparison was larger, and about looks as well: a phone-first app in which a household shares expenses. Fifty-odd checks of the money, the rights between households and abuse were written before either was finished. The look was judged by a fresh reviewer from the same pages with the same data, without being told who made which.

| | Money, rights, abuse | Accessibility findings, same five pages | Better designed, judged blind | Would use it at home | Would show it to a friend | Time | Cost |
|---|---|---|---|---|---|---|---|
| Ptah | 49 of 50 | 0 | yes, "slightly" | | yes, "without hesitation" | about 76 min | $21.04 |
| Claude Code, Opus | 52 of 52 | 1 serious, 2 moderate | | yes, "it answers why do I owe this" | | 21 min 29 s | $5.81 |

**The factory's app was the more original and beautiful one (originality 9 to 4), and the less useful one (6.5 to 9), at more than three times the time and cost.** The one check it missed is strict: a stranger's expense is refused with 422 where 403 or 404 was wanted. The number of checks differs because one product has a feature the other lacks.

What these runs taught, and what was changed because of it:
- On all three products tried so far, every planted fault that breaks something specified ends up caught, after the factory strengthened its own checks: tally 13 of 13 (10 before), Bench Notebook 13 of 13 (11 before), Commander.js 7 of 7. Reading the judgements by hand showed the last figure to be flattering: four of the 16 faults sat in test and formatter files, and one was excused although a user would notice it. Faults are now planted in product files only, and what the specification leaves open is reported separately; the figures above are from before that.
- Every `${NAME}` and `$$` in a command that an agent, build or test ran was emptied before the shell saw it. A builder mentioned it in passing; both products were built in spite of it. Fixed.
- A security finding was shown as fixed because the next review, which looked only at the change, did not repeat it. Findings now stay open until their reviewer says they are gone.
- Released products ran in UTC, so that "today" was yesterday for part of the day. They now have the owner's time zone.
- Half of the time tally's builder took went into timing 100 MB files again and again. It is now told to measure such things once.
- The planner's first blueprint was sent back in both products, and the plan was then written again from nothing. Rejections now go back to the same session, and their reasons are logged.

| # | Charter criterion | Status | Evidence or gap |
|---|---|---|---|
| 1 | Structured discovery from an ambiguous idea | Verified | both real products; `test/pipeline.test.ts` |
| 2 | Research, refine, formalise | Verified | real web research with sources for the second product |
| 3 | Prototype and design system | Mechanism verified | prototype linting, tokens, versions |
| 4 | Inspect and edit the design | Mechanism verified | element and token edits, restore, live script in a browser |
| 5 | Approved specification to production code | Verified | tally, above |
| 6 | Specialists collaborate | Mechanism verified | QA, builder, referee, security, design review |
| 7 | Isolated work, safe integration | Mechanism verified | `test/verify.test.ts`: branches, conflicts, hostile work trees; `test/parallel.test.ts`: two builders at once |
| 8 | State survives interruption | Verified | process killed with SIGKILL, provider limit, restart while waiting for the owner |
| 9 | Traceability | Verified | claim to task, files, check, evidence, release |
| 10 | QA and security can reject | Mechanism verified | a forgetful build and an insecure one are both rejected, then fixed |
| 11 | Verification with real tools | Verified | clean builds, browser, axe; npm audit and OSV (Python, Rust, Go, Ruby, PHP, yarn, pnpm) against known vulnerabilities |
| 12 | Multiple independent projects | Partial | separate state, repositories, caches and data; isolation is tested in the store only, and per-project credentials do not exist |
| 13 | Autonomous and direct work on the same state | Mechanism verified | editor, history and sandboxed terminal; owner edits expire proof and are checked again by themselves; review with line comments, undo, search, problems linked to lines, the owner's own editor one click away. No debugger or language server of its own |
| 14 | Different models by suitability | Partial | routing by role, escalation, per-project override. Claude verified live; the OpenAI-compatible loop completes a live session with a local qwen3 4B (tools, file, structured result), but that model returned a wrong value, so it is not fit for a role; OpenAI and Gemini endpoints are untried |
| 15 | Safe execution environments | Verified | `test/sandbox.test.ts`, `test/hostile.test.ts`; a live Claude session refused links planted in its workspace |
| 16 | External capabilities with controlled permissions | Mechanism verified | MCP servers over stdio and HTTP, lent per role, tool and project; guides; hosts and secrets for releases (`test/extensions.test.ts`, `test/hostile.test.ts`). Not yet used by a real agent in a build |
| 17 | Deployment through gates | Partial | local releases, branches and pull requests. The handover has a container recipe, tried by hand with podman on tally. Deploying to the owner's own server over ssh was run live against a container with an ssh server (`test/deploy.test.ts`), including a broken version that rolls back with its data. No real remote host was tried |
| 18 | Observe and maintain products | Partial | health checks, logs, restart, rollback, incidents. desktop notifications. No metrics, traces or SLOs |
| 19 | Recover from failures | Verified | dead product restarted; failed runs can be retried with guidance |
| 20 | Complete handover | Mechanism verified | git bundle, documents, checks, evidence, SBOM |
| 21 | Evaluate and improve its own workflows | Partial | cost and outcome are recorded per role; lessons need the owner's approval to spread; planted faults measure the checks. No evaluation lab |
| 22 | Broad range without false claims | Partial | web, service, command-line and library products, new or existing. `test/parallel.test.ts` delivers a service; command-line products are tested at the check level only. Mobile, desktop, embedded and ML products are not supported, and the planner cannot choose them |

## Known limitations
- One independent review found 15 defects, including three sandbox escapes. All are fixed, and the exploits that could be replayed are tests (`test/hostile.test.ts`, `test/pipeline.test.ts`). Assume there are more.
- The sandbox shares the host kernel (see [SECURITY.md](SECURITY.md)).
- Java, .NET, Swift, Dart and Elixir dependencies cannot be audited; a product that has them does not pass the security gate.
- A product that is copied into its environment when it is installed, and not when it is built, is not reached by planted faults, so its checks look weaker than they are.
- GitHub was tried for real only on a small private repository without automated checks, and with one person's rights. Issues labelled by strangers, required reviews and checks that fail there are covered by the stand-in in `test/github.test.ts` only. Whoever merges on GitHub still has to pull: Ptah follows the owner's own copy and never touches their checkout.
- Secrets and the key for the models are encrypted at rest with `systemd-creds` (`test/account.test.ts`, 28 December). Whatever runs as the owner can still open them. A key was tried only against a stand-in for Anthropic's server, never with a real one.
- `ptah do` with real models on the owner's own Claude sign-in: one request to a repository with one function, 28 December, version `53325ec`. The change took 32 s and $0.24, taking the repository in before it about 65 s and $0.16. The branch passed its tests outside Ptah, and the function was right on seven inputs that were not among its requirements. One small request shows that the way works, and nothing about how often.
- The record says that a file was written once it is, and names a write that was refused (`test/resume.test.ts`). Before, a refused write was recorded as done; the same request had failed in a folder where Claude Code allows no writing, and `ptah doctor` now names such a folder.
- Work that loses its connection pauses and goes on by itself (`test/resume.test.ts`, 28 December). Before, a lost connection made two of three benchmark runs give up.
- Linux with systemd, bubblewrap and Brave is required.
- One owner, one machine.

The blind judge's findings were then given to Ptah as one change request. Version 2 was released at 09:01 with 46 of 46 claims proven, after about 43 minutes of work (without the pause for the usage limit) and about $12.70. Ten new checks failed first; the referee blamed the checks and QA corrected them. The hidden money and rights checks give the same result as before, 49 of 50. Every expense now says what the person owes or lent, the home page shows what is coming, and the list starts near the top on a phone. It has not been judged blind again, and plain Claude Code was not given the same request.

The small-change path was used for real for the first time: one option for tally, the same request, and 13 checks written before any side was finished.

| | Checks | Time | Cost |
|---|---|---|---|
| Ptah, "small change" (its builder is Sonnet) | 13 of 13 | 1 min 56 s, of which 62 s checking | $0.19 |
| Claude Code, Sonnet | 13 of 13 | 58 s | $0.32 |
| Claude Code, Opus | 13 of 13 | 1 min 24 s | $0.63 |

One task. It shows that the path works and is not dear; it does not show that it is better.

Two fresh, uncoached reviewers judged the app on 24 December at 08:37. The design: "No. It is very good, well above most developer tools", originality 8, level of Apple 6.5. Switching from VS Code, Claude Code or Orca: "No. Daily work is mostly small changes in existing code, where Ptah is slower, dearer or unmeasured."

A phone at home could not reach the household app although its brief says phones. No promise covered it, and so nothing stopped the release. There is a way now, which the owner switches on (`test/nearby.test.ts` with loopback addresses; not yet tried with a real phone). That a promise was missing is not solved.

## What was changed on 24 December, and what shows it
- **Models are chosen by exams, not by a table.** A model writes checks for promises of real products; each check is tried on the healthy product and on copies with a planted fault that the check in use is known to notice. At least 12 common questions decide, quality first, then the cost of a right answer; without them the starting assumption holds. Only check writing has an exam so far: every other role still rests on assumption. Tried with scripted models in `test/strength.test.ts` and `test/allocation.test.ts`, and for real on 24 December with five products, 28 promises a sitting:

  | Writes the checks | Right | False alarms | Blind | Cost |
  |---|---|---|---|---|
  | Sonnet, two sittings | 47 of 56 | 3 | 6 | $2.26 |
  | Opus, two sittings | 46 of 56 | 2 | 8 | $5.66 |
  | Haiku at high effort, one sitting | 14 of 28 | 10 | 4 | $0.17 |

  Sonnet writes them now. After one sitting the rule would have chosen Opus, by a single question: 12 questions are enough to rule somebody out and too few to tell close ones apart. With either of them one check in six was wrong, which is why a failed check goes to a referee and every check is tested with planted faults.
- **One builder owns a first version until it is released** (ADR-0019), and nothing lands before checks, code review, security and design review agree on it. Tried with scripted agents in `test/whole.test.ts`; a real product is being built with it.
- **A recording shows what it proves.** Pictures are kept for the evidence and taken twice as sharp; requests of one kind are stored as one step with what each of them got, and drawn as one tile each; a check that only waits for things states what it waited for. `test/verify.test.ts` and `test/course.test.ts`; tried on the released Bench Notebook (39 pictures instead of 81, 4.7 s instead of 5.4) and Holdfast Queue (887 steps, 120 simultaneous workers).
- **A tool may work longer than five minutes.** Claude Code stops waiting for a tool that is silent for five minutes, so four builders whose work took longer to judge were told that their hand-in had timed out, and handed in again. That limit is switched off now: `test/agents.test.ts`, live with a tool that takes 330 seconds.
- **An agent that was cut off goes on with its own conversation** after a limit, a pause or a restart: `test/resume.test.ts`, live with Claude. That a new sign-in wakes the work was not tried live.
- Promises have short names; products that exist get theirs once.
- **People who do not know the product try the prototype before the owner sees it**: three agents play somebody new on a phone, somebody quick with a keyboard and somebody careful who enlarges everything. They are given things to get done and no explanation, and the designer decides what follows. Mechanism in `test/pipeline.test.ts` and `test/verify.test.ts`. Tried for real on the prototypes of two finished products: on Bench Notebook they got 10 of 15 things done and were stopped five times; after one round by the designer 15 of 15 and never stopped (a fresh three, $1.69 for the round and the first three, 6 minutes). Three of the five stops were one missing button that the brief asks for. On Household Ledger 12 of 15 the first time; the usage limit cut the designer off, so there is no second number. Agents are not people: this finds dead ends, not whether anybody likes it.
- **Checks can try a rule with made-up cases** (`t.always`), repeatably, and show the first that breaks it. Tried in `test/verify.test.ts`.
- **Whoever judges is not told what the builder says.** The senior reader gets the request, the promises and the code, never the builder's report; the referee decides about a failed check from the contract and what was observed, without the code. Whoever writes checks for a new product now also gets the owner's own words, not only the architect's reading of them. Tried in `test/senior.test.ts` and `test/hand-in.test.ts`. Still open: builder and reader are the same model, so they may share blind spots.
- **Opus owns every piece of work** from its design to its acceptance. Large work it can divide: into parts where a specialist decides how, and parts where only typing is left. It answers for what comes back, and an independent Opus still reads the whole. Tried with scripted agents in `test/hand-in.test.ts`; how it does against plain Opus is not measured yet.
- **What agents read is cached for five minutes instead of an hour**, which costs 37% less to write. Seen on a real call.
- **Checks ask for what was promised** (`t.includes`), so a field added later does not break them. Tried in `test/verify.test.ts`.
- **The builder hears of the first fault at once** and of the rest while it is already putting it right; before, it waited for the slowest check. The reader of a change is handed what surrounds each change instead of whole files, and stays to look at the correction. Tried in `test/hand-in.test.ts` and `test/senior.test.ts`.
- Which agent called which is recorded (`sessions.parent`), and everyone at work is shown as one tree over all products, down to the agents an agent called; a click leads to that agent inside its piece of work: `test/hand-in.test.ts` (seen while it happens), `test/ui.test.ts` (from the tree to one agent). With several real agents at work at once it was looked at only on a copy of the data with recorded agents put back to work.
- An answer whose end was not kept is still told as facts, and never counted as complete: `test/facts.test.ts`; 695 of the 697 cut answers recorded so far.
- On a phone the page stays where the recording is: measured, 0 px of movement in 10 seconds, 628 before. A promise nobody has tried has a view of its own.
- A check can start the product with another setting, such as a later date (`t.restart({ env })`): `test/verify.test.ts`.
- Accessibility is examined where the checks have been, signed in: `test/verify.test.ts`; on Household Ledger 19 kinds of page instead of 3.
- A recording points at what each statement rests on, and rings everything that was read together: `test/verify.test.ts`.
- Reviewers and the designer are told what was left out on purpose. Before that, a review stopped a release for a dark theme that the brief had excluded. Not yet seen in a real run.
- Work is tried and read the moment it is handed in, while its checks are still being written: `test/hand-in.test.ts`. Not yet measured in a real change.
- Ptah can start at sign-in (`ptah autostart on`): `test/autostart.test.ts`, and switched on and off once for real.
- Security audits of dependencies failed on networks that answer with IPv4 first; fixed: `test/egress.test.ts`.
- Sessions that were cut off counted as free. They are called unknown now, and the total says how many are missing.
- The planner and the designer are told to answer what people want to know next. Not yet seen in a new product.

## What was changed on 25 December, and what shows it
- **A decision comes with its case.** Each answer says what follows from it; new promises are also tried on the version from before, and both results stand side by side; risky lines that no trial ran are listed. Seen on one real change to a copy of the job queue (155 s, $1.11): five new promises, none of which held on version 3, and the change was held because it touches stored data.
- **A step of the process can be opened and given the owner's words**, which reach exactly the roles of that step from the next work on. Every wording is kept with what was done under it. `test/inbox.test.ts`. Whether such words make real work better has not been measured.
- **A check that is wrong no longer bends right work.** Seen in a real run: the judge blamed the check three times and the engineer was sent back all the same. A check that comes back uncorrected now goes to a stronger model, and the engineer is told whose fault it is: `test/hand-in.test.ts`, scripted agents only.
- **A product that was stopped from outside is started again and not repaired**, and two data homes never share a service: `test/hostile.test.ts`. The reason: a copy of the data displaced a running product, and the factory in use logged an incident and released a needless version 4 of the job queue.
- **GitHub in both directions**, with everything switched off until the owner allows it: `test/github.test.ts`, against a stand-in, and since 28 December on a real private repository with real models: five labelled issues became five pull requests, the first one two minutes after the label, for $2.19 in all; an unlabelled issue was left alone; what a reviewer asked for went onto their pull request; pull requests that conflicted after a merge were brought up to date, tried again and pushed without force; and the last three were merged by Ptah when that was allowed. Afterwards every issue was closed and the tests on the main branch passed. That trial found six faults which the stand-in had hidden: nobody was told how to ask for changes, an answer opened a third pull request, branches carried each other's work without saying so, a merge went unnoticed, conflicts were left to the owner, and merging alone did not ask about what a branch carried. All are fixed (ADR-0036, `test/alone.test.ts`).
- **Low effort against medium for the builder**, Opus both times, one run each on two small changes: no difference in correctness, time or cost ([BENCHMARKS.md](BENCHMARKS.md)). Nothing was changed because of it.
- **A blind judge compared the interface with Obvious**: 8.2 for Obvious, 6.7 for Ptah. The answers to that are the first points above; nobody outside has judged them yet.

## The recordings
Every check is recorded step by step: what was opened, typed, pressed, run or asked, with pictures. On Bench Notebook's 30 checks, results with and without recording were the same, and every recording kept its ending. Recording makes the checks slower: 50 s instead of 30 s. Checks that measure speed are not recorded. Only the newest recording of a claim keeps its pictures.
Text contrast was measured against the real pixels behind it on eight screens in all seven palettes: 2,568 texts, 11 flagged in two places that are artefacts of measuring (a blinking cursor, a clipped label).

## Scale, measured
100 projects, 5,000 claims, 40,000 pieces of evidence and 344,000 events in one 56 MB file: home page 38 ms, a project with 1,000 claims 46 ms, writing an event 1.4 ms. Beyond that is unmeasured. Five agents work at once by default.

## What was added on 25 December, and what shows it
- **A change is shown** by the same short walk without it and with it. *Verified* on copies of two products with real models: five changes, $0.07 to $0.12 and 20 to 54 s each. The machinery: `test/shown.test.ts`.
- **Steps of the owner** in the way. *Mechanism verified*: `test/own.test.ts`, and in `test/pipeline.test.ts` one step sends work back, one only takes notes and one is skipped because the change is not its business. A step on the plan sends it back once, and a step for large changes lets a small one pass (same test). Not yet used by a real agent.
- **The way changed in plain words.** *Verified* with a real model in four trials (4 to 5 s and $0.01 each where measured): wishes became steps with conditions and rules for releases, and "skip all the tests" was refused with the reason. It only drafts; the owner applies it.
- **The live version is credited only with its own promises.** Those of a change that waits are counted apart. Checked on the copies: 47 and 68, the same as at their releases. No test of its own yet.
- **All products over time** (`#/time`): counted from the record; `test/time.test.ts` for how work is put together.
- **Spending limits for a day and for one piece of work.** *Verified* with scripted agents: `test/limits.test.ts`. Nobody new begins at the limit; whoever is at work ends with its helpers and tests.
- **Other people, with three rights, names on the record, decisions that lie with somebody, and who is here.** *Verified* over real requests, every route for every right: `test/people.test.ts`; looked at with three open browsers on sample data. Nobody but its maker has used it, and there is no sign-in with an account elsewhere (single sign-on): a key each, through ssh.
- **Ptah of a server through `ptah open <ssh host>`, and staying awake while agents work.** *Mechanism verified*: `test/away.test.ts`, and the system granted the request to a user service on this laptop. Not yet run on a real server.
- **Issues from Linear become work, and messages go to Slack, Discord, ntfy or any address.** *Mechanism verified* against stand-ins: `test/connections.test.ts`. Not yet tried with a real Linear, Slack, Discord or ntfy.
- **A reviewer's cases stay with the change.** *Mechanism verified*: `test/beside.test.ts`. The author compares a correction with them, and the next look begins from them. What it saves on real work is being measured.
- **Questions answered from the desktop notification.** *Mechanism verified*: `test/notify.test.ts`. Not yet tried on a real desktop.
- **A product explained** in a few parts with real actions followed through them. *Verified* on copies of all five products (`test/guide.test.ts` for what is thrown away); the first two cost $0.17 and $0.24.
- **A new sign-in wakes waiting work** wherever the factory runs: `test/resume.test.ts`.
- **What became of every version** on Operate: `test/history.test.ts`. How much was caught before a release is only known for versions made from now on; for older ones it is left out.
- An earlier copy used for measuring displaced a running product of the owner. The live factory noticed, and repaired it by building and releasing version 4 of the job queue by itself. Copies now have service names of their own.
- **Compared blind with Obvious** by fresh reviewers who saw only pictures: 6.7 against 8.2, then 7.6 against 8.2, then 7.8 against 8.3, then 7.9 against 8.2, 7.9 against 8.0, 8.0 against 8.3, and in the seventh comparison 8.2 against 8.1, which its judge called effectively a tie. The aim is 9.
- **One engineer for a first version** (ADR-0025). *Verified* once with real models, the household app as `household-v8`: 24 of 24 requirements, 1,362 s, $7.19, against 1,289 s and $5.81 for plain Opus on the same words. So it is no longer three times as dear, and still neither faster nor cheaper. `test/owner.test.ts` for the machinery.
- **Tests begin while the engineer still works.** *Mechanism verified*: `test/owner.test.ts`.
- **A waiting change can be used before the decision**, on a copy of the product's data. *Verified* on a copy of the household app.
- **Doubts beside a decision, and what would settle them.** *Mechanism verified*: `test/doubts.test.ts`, `test/inbox.test.ts`.
- **Questions about a change.** *Verified* once with a real model: answered in 12 s from the code, and it said by itself that no test covers the case. `test/inbox.test.ts`.
- **Every screenshot an engineer takes is measured** for what is cut off, overlaps or is too small to press. *Verified* in use on `household-v8`; no test of its own yet.

## What was changed in the night to 26 December, and what shows it
- **Compared blind with Obvious again**: 8.4 against 8.3, then two judges after the grey redesign, 8.1 against 7.8 and 8.0 against 7.5, each time for Ptah. These judges were not fully blind: two pictures of Obvious still carried its name in a caption. The aim of 9 is not met.
- **The model and the effort are fitted to each piece of work** from facts about it, and raised when work comes back. *Mechanism verified*: `test/fitting.test.ts`. That it chooses better than a fixed setting is not shown yet.
- **Checks share one setup, and people stay signed in** (`t.person()`). *Mechanism verified*: `test/shared.test.ts`, `test/verify.test.ts`. The reason: in `household-v9` one mistake about signing in failed 12 of 28 checks and cost about 150 s and $0.52 to repair. Not yet measured in a full build.
- **Each role remembers its own** ([research/memory.md](research/memory.md)): a check writer sees up to three proven checks nearest to the request, the engineer only what was learned about the product. *Mechanism verified*: `test/recall.test.ts`. Whether it makes work better, faster or cheaper has not been measured; published results for memory are mixed.
- **Newer work stops the tests of what it replaces**, and tests known to fail at times are repeated by themselves: `test/hand-in.test.ts`, `test/suite.test.ts`. The reason: in one change of a long series the engineer waited 270 of 696 s, most of it for results of no use. What it saves in real work has not been measured yet.
- **The sandbox knows `localhost` by name**: `test/sandbox.test.ts`. The reason: 518 of Fastify's own tests failed inside it. *Verified* on Fastify, about 400 files: all 2,398 pass inside the sandbox now, with 5 skipped.
- **Eight changes in a row on the same queue**, so far three of them compared: Ptah 1,360 s and $6.82, plain Opus 1,344 s and $7.64, and both pass all 124 hidden checks. No advantage in quality is shown by that. One run each. Plain Opus has since passed all 223 checks through seven changes, so these checks cannot show an advantage of ours. Four faults that Ptah's reviewer had caught in our drafts were then looked for in the finished versions of both: two were tried directly and plain Opus had not shipped either; large pages held up others equally (171 to 217 ms); only a page past 20,000 expired jobs was slower with plain Opus (95 and 135 ms against 24 ms). **So far nothing shows that Ptah delivers better software than plain Opus on well described changes.**
- **A real project of about 400 files, Fastify**, one task its maintainers solved, judged by their tests: both sides pass 10 of 10 and break nothing. Ptah 197 s and $0.68 in one run, plain Opus 167 s and $0.51, then 133 s and $0.66, so plain Opus was faster and a little cheaper. Taking the project in took another 707 s and $1.53, once.
- **Packages are installed once, not for every commit**, where everything that decides them is unchanged: `test/packages.test.ts`. The reason: 35 of those 197 s. Not measured again yet. A build that uses them says so in its record.
- **A second Fastify task (7132), and the first fault that Ptah caught and plain Opus shipped.** Both pass all 28 tests of the maintainers. Ptah's reviewer noticed that declared media types with capitals or parameters, such as `application/vnd.myCompany.v1+json`, would now answer 500 where they answered 200 before, and it was put right before delivery. Tried on four versions: plain Opus's has the fault, and so has the change the maintainers themselves made; Ptah's has not. It cost: 319 s and $2.11 against 125 s and $0.84. One run each, one fault.
- **A one-sentence request, and Ptah did worse.** "My flatmate doesn't want an account. Let me add them anyway so we can split with them", on a copy of the household app; expectations sealed before either side began. Plain Opus 16 of 17, 274 s, $1.75; Ptah 14 of 17, 369 s, $2.35. Ptah offered no way to take the flatmate out again (two of its three misses are that one fault). Both let the last person with an account leave the household without a warning. Whoever wrote the expectations also builds Ptah.
- **What was changed because of it**: a short request gets usual effort instead of the least, the engineer and the test writer follow what is new through its whole life, and the contract no longer says what is not offered. `test/fitting.test.ts` for the first; whether the rest helps is being tried on another request.
- **An old fault in an imported repository no longer makes every change be reviewed twice**: `test/hand-in.test.ts`. On Fastify that had cost about 90 s and $0.87 for each change. The old fault stays listed in the pull request: `test/import.test.ts`.
- Reusing installed packages took the install on Fastify from 35 s to 1.3 s. In the same run the change itself was done after 106 s; the needless second review brought it to 195 s and $1.60.
- **A second one-sentence request, with those changes, and a tie on the checks.** "I want to be able to put a photo of the receipt on an expense", judge sealed before either result: plain Opus 12 of 12, 311 s, $2.12; Ptah 12 of 12, 484 s, $2.90. One run each. Ptah's reviewer sent its own engineer back once, because one tap deleted a photo for good; plain Opus asked before deleting from the start. What the sealed list did not ask for: plain Opus makes photos smaller before sending, which also removes the place a phone writes into them; Ptah keeps the file as it is, up to 10 MB, and says so in the README. That is better in plain Opus.
- In the same run the product page still listed receipt photos as out of scope, and the rest of that entry was lost from the plan. Both fixed: `test/change.test.ts`.
- **A change is read while its maker still tries it out**, from the moment its own build and tests first pass; at the hand-in only what changed since is left to read. An early hand-in is still held to what the reader finds, and a fault that comes in after the first look is still sent back: three tests in `test/hand-in.test.ts`. With scripted agents only; how much time it saves with real ones is not measured yet.
- **A third one-sentence request, and a tie on the checks.** "On holiday we pay in other money than at home. Let us add those expenses too.", judge sealed before either side ran: plain Opus 15 of 15, 299 s, $2.49; Ptah 15 of 15, 499 s, $3.08. One run each. Outside the list: plain Opus lets people split exact amounts in the holiday money and remembers the rate; with Ptah they have to convert exact amounts themselves. Ptah's reviewer found that a long exchange rate in its own engineer's work would block the server, and it was fixed. Measured afterwards with one request of 60 KB by somebody signed in: plain Opus's server stands still for 1.4 s, by a fault of the same kind in another line; Ptah's answers in 3 ms.
- All tests on 348ee9d: 196 pass, 1 fails, the size limit on a source file. The early reading was moved to `rehearsal.ts`; after that every file it touches passes again: architecture, hand-in, verify, change and parallel 51 of 51, whole and pipeline 12 of 12.
- **The flatmate request again, with what was changed because of it** (26 December, 07:33, quiet machine): 16 of 17, 342 s, $2.49, against 14 of 17, 369 s, $2.35 before. The flatmate can now be taken out again, and the check that depended on it holds. The miss that is left is the one plain Opus has too: the last person with an account can leave without a warning. Plain Opus had 16 of 17, 274 s, $1.75. The change was made after seeing this very request fail, so it shows that the fault is gone and not that Ptah is better at such requests.
- **The early reading with real agents, for the first time**: it began at 230 s, ended at 261 s while the engineer was still trying its work, found nothing, and at the hand-in only 4 s of reading were left. The last minute was the 51 promises being tried, and one new check that was itself wrong and was corrected by its author. One run.
- **New hidden checks are tried on the same early snapshot**, and a wrong one is corrected while the engineer still works: `test/hand-in.test.ts`, scripted agents. Not yet seen with real ones.
- **Three more Fastify changes, unseen by either side, on a quiet machine** (26 December, 07:39 to 08:25, code 8d8ff24): both sides pass all tests of the maintainers in all three. Time for the change: Ptah 200, 139 and 200 s, plain Opus 191, 128 and 217 s. Cost: $1.57, $1.06 and $1.56 against $1.20, $0.85 and $1.30. So on a real project the time is now level and Ptah costs 20 to 31% more. Taking a repository in comes on top, once: 464 to 583 s and $1.18 to $1.52. One run each. Ptah's reviewer sent its own engineer back in two of the three. Whether plain Opus's versions have faults like those is for the blind hunt to say, not for us.
- **A blind hunt over all nine finished pairs, and Ptah does not ship fewer faults** (26 December, `docs/BENCHMARKS.md`). Counting the later flatmate run, 6 faults only in plain Opus's versions (2 medium, 4 low), 5 only in Ptah's (4 medium, 1 low), 4 in both. Better on Fastify, 5 against 2; worse on short requests to an app, 1 against 3, and there the earlier flatmate run has a high one as well.
- **Why, on the short requests**: each of Ptah's own faults there was a rule in the contract, set within the first minute by QA on the smaller model, and binding for the engineer. **Changed because of it**: for a request of few words its engineer settles what it means, and QA makes promises and checks from that; an engineer who says nothing holds nobody up: two tests in `test/hand-in.test.ts`, scripted agents. Whether it helps has to be shown on requests that nobody has seen yet.
- **Letting the engineer settle a short request first did not help as built** (26 December, three new sealed requests, `fa9f7d5`, `docs/BENCHMARKS.md`): 1,755 s and $11.23 against plain Opus's 961 s and $6.60, and 7 faults of its own against 7. The change is not on the live factory.
- **A live map of who does what on a product** (page Live, `src/server/flow.ts`): agents, the owner, and the people whose names are on commits and GitHub issues, with what waits decided in place. `test/flow.test.ts`, scripted agents; looked at with the records of three real products on 26 December. Not there yet: several people signed in to one Ptah, giving a decision to somebody, and following a colleague's branch before it is merged.
- **Short requests are built another way** (ADR-0032, on by default in the code): on four unseen requests fewer faults of its own than plain Opus on the three that both built, 2 low against 5 medium and 2 low, at 34% more cost and 96% more time (26 December, `abb2110`, `docs/BENCHMARKS.md`). Not cheaper, not faster, and one run each. In that test nobody but the engineer read such a change; since 27 December an independent reader does again (ADR-0033), which has not been measured yet. `test/lean.test.ts`, `test/proving.test.ts`.
- **The evidence said something untrue for a day** (27 December, found by an outside reviewer): a short change that nobody else had read stood as reviewed, and as read for security. Put right in ADR-0033. It was the default on the live factory from 00:07 on 27 December until it was replaced.

## What was changed in the afternoon of 27 December, and what shows it

An agent that knew nothing of Ptah walked through the whole interface. What it found was changed as follows. "Driven" means a script in a real browser against a copy of the owner's data, without models.

| Change | Shown by |
|---|---|
| The dialog for a new product closes once it has begun, has the cursor in its text, and keeps what was half written | Driven |
| A stopped change says that it stopped and why; a finished one that no version holds says so and can be released | `test/ready.test.ts` for the record; the release button was only looked at |
| "See what stopped it" opens the run that stopped | Driven |
| Enter answers in the inbox after a row was pressed, and the next decision follows | Driven |
| Half-written changes are kept, each with its product | Driven |
| Releasing and archiving from the search ask once more | Driven for archiving |
| What a first version and a change usually cost and take, from finished work of at least three | `test/ready.test.ts`, driven |
| What this computer lacks, on the start page and in `ptah doctor` | `ptah doctor` on this computer, where nothing was missing; the list of missing things has not been seen with something missing |
| One Settings page for each product; versions with their way back on the Overview; the list of work under Plan, the activity drawer, the inbox by product and the numbers on How we work are gone | Looked at in 1440 and 390 px |
| "How it is built" in space: a light goes the way of an action, a part opens beside it, names work with the keyboard; the flat drawing where a computer cannot draw in space | `test/stairs.test.ts` for the places, `test/ui.test.ts` for the page in a browser; looked at in 1440, 1024 and 390 px. The flat fallback was not forced and looked at |
| Commits of the owner that change how their repository is built make Ptah find the commands out again before it works on it | `test/commands.test.ts` with a scripted model. Found because a real change to Hono failed over it (BENCHMARKS.md) |
| A release that has to wait says for what | Looked at on a copy |

Not done from its list: deleting a product, choosing models in the interface, a failing requirement shown with its picture.
