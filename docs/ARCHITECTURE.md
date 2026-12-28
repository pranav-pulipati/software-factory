# Architecture

A modular monolith: one Node process, one SQLite file, one git repository per product.

```
 UI (React, served locally)            CLI
        \                              /
         server/   HTTP + event stream, bearer token, loopback only
              |
         factory/  discovery, blueprint, design, qa, build, verify, review, release, handover
          /      |          \            \
   engine/    agents/      sandbox/      ops/
   durable    providers,   bubblewrap,   releases, front proxy,
   runs       router,      egress        health, rollback, incidents
              tool broker  proxy
          \      |          /            /
                 kernel/   SQLite: events, graph, claims, evidence, usage
```
Dependencies point downward. `test/architecture.test.ts` enforces this.

`factory/` itself is made of parts, and each knows only those before it (the same test enforces that): `place` (where a product lives) → `origin` (the owner's editor, repository, pull requests) → `checks` (hidden checks and who is wrong when one fails) → `reach` (which lines run while each promise is tried) → `consent` (where the owner wants to be asked) → `tools` (what agents may use) → `commands` (how the owner's repository is built and tested, found out again when their commits change it) → `gates` (review, security, accessibility, operability) → `work` (one piece of work until it is accepted) → `planning` (what is promised, and the hidden checks of a change) → `learning` (lessons, the owner's rules) → `faults` (tests of the checks, exams for models) → `prototype`. `factory.ts` alone knows them all and holds the order: what the owner can ask for, planning, promises, release.

## The central model: claims with proof
- A **capability** is something the product lets a person do.
- A **claim** is one observable statement about it, such as "Adding an expense updates the total without a reload".
- A **check** is an executable, black-box test of one claim, written from the specification by QA and hidden from the builder.
- **Evidence** is a recorded execution: check hash, commit, verdict, observations, output, screenshot.

A claim's state is derived, never set by an agent:

| State | Meaning |
|---|---|
| `unproven` | no executed evidence |
| `proven` | latest evidence passed, and no behaviour of the product has changed since |
| `stale` | passed once, but code has changed since; checked again automatically after an owner's edit |
| `refuted` | latest evidence failed |

Any change to behaviour expires every proof, because no static rule can say which claims a change leaves alone. Only documentation and design files are exempt. Each merge therefore runs the claims of its own task and everything that held before.

**Strength.** After a delivery the factory plants up to 16 faults, one at a time, in copies of the verified build and counts how many the checks notice. A fault that slips through marks a weak check or behaviour that no claim covers. The number is advisory and never holds a release.

## Existing repositories
`ptah add` clones the owner's branch, has an architect describe what the code does today, writes checks for that, and records what holds. A claim that fails at import is shown as refuted: it is an old fault, not a regression. From then on:
- Each finished change arrives in the owner's repository as a branch, `ptah/<name>`. The checkout, the index and existing branches are never touched.
- New commits on the owner's branch are taken in and checked. If both sides changed the same lines, the owner is told which files.
- A pull request is pushed and opened only when the owner presses the button, with the owner's own `git` and `gh`. Its checks and review state are read back. A branch holds its own change alone, built and tried as it is there, even when other work is not merged yet (ADR-0036).
- Security review looks at what changed since the last review that passed.

## First versions
One engineer owns a first version from the owner's words to the release (`owner.ts`, ADR-0025).

1. The interview and the brief say what is wanted.
2. The owner of the product (Opus) settles the plan first, with one tool: the contract, the requirements and how the product runs. The machine refuses a plan that cannot be tried from outside.
3. At that moment two things start at once: independent test writers get the contract and the owner's words, never the code; the same session goes on to build everything, pages included.
4. It builds, runs its own tests, and looks at its pages. Every picture is measured as well: what is cut off, overlaps, scrolls sideways or is too small to read or press is said beside it.
5. The hand-in is judged like that of a change: hidden tests, a reader who looks for security too, and a design review of the pages, all at once. What failed goes back into the same session, which still knows its own work.

Where the owner wants to approve the plan or the design, an architect writes the plan, a prototype is drawn and tried by people played by agents if the design is asked for (`prototype.ts`), and building begins after the yes. Which of the two ways a run takes is settled when it begins.

## Changes
A change to a product that exists has one path, whatever its size.

1. A builder starts from the owner's words at once, in its own work tree. The files that matter most are already in its prompt (`factory/pack.ts`), and one tool call can make many edits and run a command, so that few turns go into looking around. One builder owns the work until it is accepted; Opus, as long as nothing else has proved better. It owns the outcome, not every line. Large work it can divide with `delegate`, several parts at a time: a part is either *yours*, where a specialist decides how inside a boundary and reports what was decided, or *settled*, where only typing is left. Which model takes which is an assumption until an exam decides it (`factory/allocation.ts`). Helpers share the work tree.
2. Beside it, an independent QA session writes down what will be true (`promise`) and the hidden checks for it (`write_checks`). It sees the released version and never the builder's work. The promises reach the builder as a message; the checks never do. A change that rewords a promise already made waits for the owner.
3. The builder calls `hand_in`. The commit is built from a clean export, and everything runs beside each other: the product's own test suite, every check the product ever got, the mechanical security checks and one strong reader. None of it waits for checks that are still being written; those join when they are there. If the promises are corrected meanwhile, the work is judged again by the new ones. What failed goes back into the same session, all at once.
4. When one of the new checks fails, the QA session that wrote it is still there and answers for it: it corrects the check, or says what the product does wrong. A corrected check still has to fail on the released version. What fails after that, and every older check, goes to the referee. In an existing repository the builder can object to a finding by naming files that the owner had before; the referee reads them from the owner's commit, and can find that the contract is out of date and correct it (ADR-0034).
5. The commit that was accepted is the commit that is released; nothing is verified twice.

Several changes run at once. Each lands only when it was verified on top of everything that landed before it, and releases go one after another. Promises of a change that has not landed are not expected of `main`.

**The reader** (`factory/senior.ts`) starts when the engineer's own tests first pass (`factory/rehearsal.ts`) and reads at the hand-in what changed since. It reads every change the way an experienced engineer would: whole functions around what changed, what was asked and what is promised. It looks for what no check thought of: work that grows with old data, races, upgrades from the version in use, security, code that makes the next change harder. Critical and high findings stop the change. A medium one goes back once, and up to three times when the reader ran the case and saw it go wrong (`seen`) or it worked before (`broke`); a small thing that used to work goes back once. What was seen to go wrong and is let through is on record and told to the owner with the release. What the early look finds only after the hand-in goes back at once instead of being looked at a second time, and the hand-in after that is read in full. After a fix it reads only what is new and answers for its earlier findings. It is told what the builder is told: the same standard is in the builder's instructions, because a fault that is never written costs nothing to find.

It is also told what a referee has already decided in this run, so that two judges who disagree cannot send the work back and forth until it is given up.

**Requests of a few words** (`factory/lean.ts`, `factory/proving.ts`, ADR-0032 and ADR-0033). Below 40 words most of the need is left unsaid. The engineer gets much shorter instructions, says with its first change what it takes the request to mean, and independent checks are written from that. Before it hands in it tries to break its own work. The independent reader reads every such change too; where the request is about rights or secrets, it can also run things in a copy of its own.

**Changes to a repository its owner had already** (`factory/proving.ts`, ADR-0035). The independent reader of every such change gets the old version (`before/`) and the new one (`now/`) in a copy of its own and runs the same cases on both. A difference that nobody asked for is a finding.

**The product's own tests** are judged fairly: a change answers only for a test that fails in every try and does not fail on the version before it.

**What its author does not say.** `GET /api/projects/:id/changes/:change` answers with one page to stand behind (`server/report.ts`): before and after, risk by kind of harm, what to read first, what was decided and what was caught. Risk is counted (`factory/risk.ts`): each promise is tried once more with coverage on (`factory/reach.ts`), and the lines of the change that nothing ran weigh as much as what they could harm.

## Where the owner decides
`consent.ts` holds a release when the owner asked for that: `always`, only when it is not fully `proven`, or `ask`, for each kind of harm. `server/inbox.ts` collects every open decision of every product: questions, plans, designs, held releases, failed work, incidents, and rules that Ptah proposes from what its reviewers keep finding, at most three a day. Rules the owner accepts are given to the reader, who names the rule a finding breaks, so that `server/practice.ts` can say how often each one caught something.

## Steps of the owner
`own.ts` lets the owner put up to six steps of their own into the way: on the plan before anything is built, beside the readers of a change, or as the last look before a release. Each says in plain words what to look for, which kinds of harm and which size of change it is for, and whether what it finds sends the work back or is only noted. A step that did not look can neither find nor close anything. The fixed steps cannot be taken out. Every change makes a new version, and an earlier one can be put back. A wish in the owner's words is turned into a draft by an agent that can change nothing itself.

## A change is shown
For a change people can notice, `shown.ts` walks the same short way through the product without it and with it, side by side. The walk is written by an agent, executed in the sandbox like a check, and kept only if both sides really differ.

## The product as it is built
`server/anatomy.ts` reads the parts of a product from its code, puts each below everything that uses it, and adds the way of each promise from what was counted in `reach`. Nothing in it comes from a model. On top of it `guide.ts` has an agent group the files into four to seven named parts and follow two or three real actions through them. It is thrown away unless every file has a part and every part a step names really ran while that promise was tried.

## Talking to working agents
Whoever starts while a tool of an agent is being served works for that agent; the workforce records it, so the tree of who works for whom (`GET /api/work`) is known and not guessed from times.

Every session has an inbox. The owner's message is delivered at the agent's next step, and is also added to the guidance of the run, so a retry does not forget it.

## Where a released product can be reached
A product listens on a private socket. The factory's front door gives it one loopback port, and holds visitors' connections while a release is swapped. The owner can open that door to the network they are on, for phones at home (`ops/nearby.ts`): one exact address, never every address of the machine, only on a private range of a real adapter, and only while the same router is there. Closing it ends the connections that are open. The firewall stays the owner's business: the interface shows the command and never runs it.

## Extensions
MCP servers and guides, see [EXTENDING.md](EXTENDING.md). The factory is the client and lends the tools through its own broker, so every provider can use them and every call is in the session log.

## Durable engine
Workflows are ordinary async functions. `ctx.step(key, fn)` stores its result in SQLite; after a crash the function runs again and finished steps return the stored result. `ctx.wait(name)` parks a run until an owner signal arrives, for seconds or weeks. Provider limits park a run until the reset time, and so does a lost connection, which is tried again every 15 seconds; the same conversation goes on. What a cut-off agent had used is still counted. Steps interrupted mid-flight run again, so each one starts by resetting its own workspace.

## Which model, and how hard it thinks
`fitting.ts` weighs every task by facts known beforehand, such as how many files and promises it touches, and starts each role on the step of its ladder that fits. Whoever decides, builds or judges is Opus on every step; only the effort changes. Work that somebody independent sends back goes up a step while it is still running. What was right the first time is counted, per role and weight, and moves the next start. Every session records why it got what it got.

## What is remembered
`recall.ts` gives each role only what is about its step: the builder gets the owner's rules and what was learned about this product, whoever writes checks gets the nearest checks as examples. A check is shown only while it holds on the current version, so a memory that is out of date is gone by itself. Whether this makes the work faster or better has not been measured yet.

## Standing orders
What the owner says once and somebody looks after from then on (`orders.ts`): every so often, or after each release. Whoever looks works in a copy and brings back proposals with what they saw; nothing is a good result. A proposal waits in the inbox unless the owner allowed it to begin, and every check and release rule holds even then.

## From a terminal, and from other agents
`follow.ts` reads the same event stream as the interface: `ptah do` prints it and sends what is typed to the engineer who owns the work. `mcp.ts` offers the same to any agent that speaks MCP, as four tools: `start`, `wait`, `tell` and `status`. None of them approves, merges or releases, and none takes a new repository in, because that costs the owner money.

## Taking a repository in
The architect that reads it has `clean_build`: its commands are tried by the build that Ptah itself uses from then on, whose result is kept, so nothing is built a second time to check the answer. Known weaknesses of packages that were there before are one finding, not one for each.

## Merge discipline
`main` is always verified. A task works in its own git worktree, merges `main` into itself, passes build, tests and claims *there*, is squashed to one commit, and only then fast-forwards `main`.

## Source of truth
SQLite is authoritative for state; git for code. Every state change writes an append-only event in the same transaction. The handover exports all of it as Markdown, JSON and plain git, so the product never depends on the factory.
