# Architecture decision records

### ADR-0001 Modular monolith, local first
One process and one database file. Splitting it buys nothing for a single owner. Module boundaries are tested so that workers can be extracted later.

### ADR-0002 Node 26, TypeScript run directly, built-in SQLite, few dependencies
Node now runs TypeScript, ships SQLite and has a test runner, so the server needs no build and almost no packages. An agent-running process is a supply-chain target, which makes a small dependency tree a security property. *Rejected:* Rust (slower iteration where the bottleneck is model latency), Python (weaker sharing of types with the UI).

### ADR-0003 A small durable engine instead of Temporal, Restate or DBOS
Temporal and Restate need a server and DBOS needs Postgres; the factory is one process on a laptop. The needed subset (memoised steps, retries, signals, timers, parking on limits) is a few hundred lines over SQLite, tested by killing the process. *Revisit* when work runs on more than one machine; the step API is close enough to DBOS to move.

### ADR-0004 Agents cannot execute code; a broker does it for them
Claude Code runs with `--restricted`, file tools confined to the workspace and no shell. Its only way to run something is the factory's `run` tool, which executes in bubblewrap without network, home directory or credentials. *Rejected:* the whole agent in a container (credentials would sit beside untrusted code); `sandbox-runtime` (a beta whose reads are allowed by default); microVMs (stronger, and the intended path for remote execution).

### ADR-0005 Drive agent CLIs through a provider interface, not a home-made coding agent
Claude Code is the default because its harness is better than one I would write. A second adapter runs a compact tool loop over any OpenAI-compatible endpoint, which covers OpenAI, Gemini, Ollama and llama.cpp. *Terms:* the owner's subscription is for the owner's own use; a distributed version must use API keys.

### ADR-0006 Hidden black-box checks, a null product and a referee
QA writes checks from the specification, through process, HTTP or browser only. That makes verification independent of language and hard to game. Checks must fail against a null product. A referee separates product defects from check defects, and cannot grant a pass.

Once a version is released, a check is also tried on that version while it is written: it has to get through its setup there and stop where the new behaviour is first needed. A check can kill the product and start the previous version on the same data, because a first measured change lost about 400 s to three checks that had to improvise both.

### ADR-0007 One builder by default; parallel only with disjoint ownership
Integration is where parallel agents fail, so the plan has to earn parallelism, and `main` only moves to a verified commit.

### ADR-0008 Browser-based interface first, native shell later
The interface is served on loopback and opened as an app window. Electron or Tauri would add packaging work and no engineering capability yet.

### ADR-0009 Local releases: systemd user units, unix sockets, hold and swap
A release is the exact directory that was verified, running read-only in the same sandbox. The front proxy owns the public port. On a new release it holds incoming connections while the old version stops and the new one starts. *Rejected:* blue-green, because both versions would write to the same data directory at once. If the new version is not healthy, its data changes are discarded and the old one returns. Remote targets come later behind the same interface.

### ADR-0010 Prototypes are framed from their own URL
A `srcdoc` frame inherits the interface's content policy, which rightly blocks inline scripts. Prototypes are served with their own policy and an opaque origin instead, addressed by an unguessable ticket, so the owner's token never appears in a URL.

### ADR-0011 Any change to behaviour expires every proof
The first version expired only the claims whose task owned the changed files. An independent evaluator showed that a claim could stay "proven" while a shared file broke it. *Rejected:* dependency analysis, because it cannot see data, configuration or timing. The cost is running every check again, which needs no model.

### ADR-0012 The owner's repository only ever receives new branches
Working in the owner's checkout would be simpler and would one day destroy uncommitted work. The factory keeps its own clone and delivers `factory/<name>`.

### ADR-0013 Review and hand-editing stay light; the owner's editor is one click away
Ptah shows changes side by side, takes comments on lines, searches and edits. It does not imitate language servers and debuggers. "Open in editor" opens the real files, and edits made there are taken in and checked. *Consequence:* someone who edits by hand all day still keeps an editor open.

### ADR-0014 The checks are tested too
"Proven" is worth as much as the check behind it. Planting faults measures that for each product, with the misses listed.

### ADR-0015 The factory, not the agent, is the MCP client
Passing server settings to each agent would tie extensions to one provider, hand it the credentials and leave no log.

### ADR-0016 A change is one warm session, judged by execution
Changes used to go through an architect, a plan, checks, build tasks, verification and review, one after another. On four comparisons plain Claude Code was faster every time and never less correct. What published measurements say agrees: the harness around the same model barely changes how often it succeeds, cost comes from repeated context and the number of steps, and handing a dependent chain from agent to agent does not pay. So a change is built by one session that keeps its context until the work is accepted, and everything else happens beside it. *Rejected:* keeping the plan for changes, because the owner's words and the code already say it.

### ADR-0017 The smallest model that the checks accept
*Superseded by ADR-0020.*

An independent check makes the builder's model matter less: what it breaks comes back to it. So the first attempt goes to the smallest model, and only refused work goes to a larger one. *Consequence:* the checks carry the quality, so they are measured with planted faults and not assumed to be good. The numbers are in STATUS.md.

### ADR-0018 Whoever wrote a check answers for it
Wrong checks were the most common cause of delay. A referee and a new QA session had to read everything again to repair a quoting mistake. The author still knows why the check was written so. It could be tempted to weaken it, so a correction is refused when it no longer tells the new version from the old one, and it is asked only once for each check.


### ADR-0019 One builder owns a first version until it is released
A new product used to go to several builders in turn: one for the service, one for the pages, one for what reviewers found. Each had to learn the code again, and the reviewers spoke only after everything had landed. On the household app that cost $10.21 for builders alone and came to $21.04 against $5.81 for plain Claude Code. Now one Opus session builds the whole. It starts with what lies under the pages while the design is made, takes the design when it is there, and hands in its work; checks, code review, security and design review look at the same candidate beside each other, and what they find goes back to the session that knows the code. Nothing lands before all of them agree. *Kept:* a product of several programs that share no code still has several tasks. *Consequence:* the context of one session carries a whole product, so it gives closed parts away.

### ADR-0020 Frontier intelligence leads; smaller models only do what it has settled
A small model whose work is caught by checks looks cheap, and what the checks do not see gets worse: structure, taste, the case nobody promised. The owner decided that Ptah has to win at equal intelligence. So Opus plans, designs, writes the core, reads and judges. A smaller model gets a part only when Opus has settled how it is done, and Opus answers for the result; jobs with an exam, such as writing checks, go to whoever does best in it. *Rejected:* a cheap first attempt with a strong model for what is refused, although it costs less and a published guide recommends it. *Consequence:* time and cost have to be won by better organisation: work side by side, nothing made twice, nothing read twice.

### ADR-0021 Pages are designed in the product, by a second engineer, along a written interface
A prototype was drawn, tried and approved, and then built a second time in the product. On the household app the drawing cost $3.41 and the builder waited for it until second 1,194. Now the plan also writes the interface between the pages and what lies under them, as a file of types and signatures. A design engineer makes the pages at the same time as an engineer makes the rest, in a folder of their own, and starts before the plan is ready, because what a product looks like depends on the idea. Only the paths the plan names are taken over. *Rejected:* two people in one workspace, whose half-written files break each other's tests. *Where the owner wants to approve a design first, the prototype remains:* nobody should have to approve code.

### ADR-0022 The owner decides where they decide
"Ask before everything" makes the owner a bottleneck and "ask nothing" makes them a spectator. The owner says once, in plain words, where they want to be asked: the questions, the plan, the design, and before a release for each kind of harm a change could do. Every open decision of every product waits in one inbox, each with a recommendation. A rule can hold a release back; nothing an agent says can let one through.

### ADR-0023 Risk and structure are counted, not judged
A model asked how risky a change is, or how a product is built, answers fluently and cannot be held to it. So both come from execution: which lines ran while each promise was tried. The risk of a change is what its lines can harm times how many of them nothing ran. The picture of a product is its real parts, its real imports and the way of each promise through them. *Consequence:* lines that run in every promise, mostly the product starting up, count for none; styles and settings cannot be followed and are left out.

### ADR-0024 Explanations come from a model and are held against the record
A picture of files explains little to somebody who did not write them, and a fluent explanation can be wrong. So an agent names the parts, tells the action and writes the walk that shows a change, and the machine throws away whatever the record does not bear out: a part that did not run, a moment that does not exist, a walk whose two sides are the same. *Consequence:* some products have no guide or no demonstration for a while; the counted view is always there. The owner's own steps follow the same thought from the other side: they can add a look and hold work back, and nothing they say can let work through.

### ADR-0025 One engineer owns a first version, and is tested while still working
ADR-0021 put a planner, two engineers and an interface between them in front of a first version. It cost $18 for a household app that plain Opus made for $6, and most of the difference was agents telling each other what one of them already knew. Now, unless the owner wants to approve a plan or a design first, one engineer on the strongest model settles what the product has to do, designs it and builds all of it in one conversation. Independence moves to where it earns something: others write hidden tests from the requirements alone, and others read the code. They begin when the engineer first looks at the running product, on a commit of that state, and what they find arrives while the engineer still has everything in mind. *Rejected:* dropping the hidden tests, since on the first run they found faults the engineer had not. *Consequence:* the cost of a first version is mostly one long conversation. ADR-0019 and ADR-0021 hold only where a plan is approved first. Two runs so far; the numbers are in `BENCHMARKS.md`.

### ADR-0026 A doubt comes with what would settle it
Beside a decision stood "the design was not looked at since the last change", and the advice was still to release. A warning that leaves the work to the reader is ignored. So a doubt that somebody can settle is an answer of its own, it is the advice until it was tried once, and then the owner is asked again. Questions about a change go to somebody who did not build it, who reads the code and the record, says what nobody tried, and can only propose. *Consequence:* the owner may be asked twice about one change.

### ADR-0027 Each task gets its own model and effort, weighed by facts
One setting for each role wastes on easy work and starves hard work. How hard a task is cannot be read off its words, and a model's own guess is unreliable (`docs/research/models-and-effort.md`). So `fitting.ts` weighs what can be counted: promises to keep, lines to read, files, and whether a mistake could let somebody do what they must not. Work starts where its weight says, goes up in the same session when somebody independent sends it back, and outcomes move the next start. Whoever decides, builds or judges is Opus on every step; there only the effort changes. *Learned the hard way:* a short request was taken for a small one and got the least effort; on the first one-sentence request Ptah lost to plain Opus. Few words now mean that much is left to decide. *Consequence:* that it chooses well is not proven; there are too few outcomes.

### ADR-0028 Memory is small, by role, and only of what was tried
Published results are sobering: most memory systems did not help agents, and notes written by a model about a repository made them slightly worse and dearer (`docs/research/memory.md`). So nothing is summarised and handed round. A check writer sees up to three checks nearest to the request that hold on the current version; an engineer sees lessons about the product and the owner's rules; nobody sees what another role remembers. *Rejected:* one shared memory, a vector store, and notes about the repository. *Consequence:* little can go stale. Whether it helps is not measured.

### ADR-0029 What an install brought is kept under everything that decides it
On a repository of Fastify's size, installing the same packages for every commit took longer than the change. `packages.ts` keeps them under the manifest, the lock and settings files, the command and the version of Node, and only where all of these are known; anything unusual is installed as always. *Consequence:* 35 s became 1.3 s there; disk space is used for it.

### ADR-0030 A change is read while its engineer still tries it out
The engineer took about as long as plain Opus, and the review came on top. Now the reader starts on a snapshot when the engineer's own tests first pass, and at the hand-in reads only what changed since. The early look does not count as a round, so it is as strict as before; nothing of it goes on record, and nothing is accepted by it. The new hidden checks are tried on the same snapshot, so that one that is itself wrong is corrected before it can hold anything up. *Rejected:* reading less, or only sometimes: the two faults that plain Opus shipped and Ptah did not were found by this reader. *Consequence:* some reading is spent on code that changes again. The time saved is not measured yet.

### ADR-0031 What a short request means is settled by its engineer
*In doubt since 26 December: in its first measurement it brought no fewer faults than plain Opus, and Ptah was 83% slower. See `docs/BENCHMARKS.md`.*

Promises and checks came from one agent that began at the same moment as the engineer. That is right where the owner spelled the behaviour out. Where they did not, it made the product's decisions, quickly, on the smaller model and without seeing the pages, and these bound the engineer. A blind hunt found four faults in such work, all of them rules set that way. Now the engineer says first what the request means, and QA promises that and writes the checks, still without seeing the work. *Rejected:* a larger model for QA, which would think the same thing through twice; and no promises for such requests, which would leave nothing to check. *Consequence:* the checks begin about a minute later, and an engineer who misunderstands the request is caught by the reader and not by the checks.

### ADR-0032 The engineer of a short request is told little, and tries to break its own work
For a request of fewer than 40 words to a product that exists, the engineer gets the request, a few ground rules and the tools instead of 900 words of advice (`factory/lean.ts`). It says what the request means as it begins to write, and QA makes promises and hidden checks from that; so the stronger model decides the design, not the lesser one. Before it hands in it tries to break its work with a script (`factory/proving.ts`). Why: with the long advice it thought for up to five minutes before writing, and a separate reader paid a quarter of the whole cost, mostly to understand the change.

What is given up: nobody but the engineer reads such a change. The record says so on the change itself. The hidden checks, the scans and the clean build stay. First versions, longer requests, and requests whose own words speak of rights or secrets (`SENSITIVE`) keep a separate reader; for short ones it can also run what it doubts, in a copy of its own. (Changed the next day: ADR-0033.) A change that turns out to touch rights without the request saying so is not caught by that rule. This replaces the waiting in ADR-0031. Measured in `docs/BENCHMARKS.md`; `FACTORY_SHORT=usual` turns it off.

### ADR-0033 Every change has an independent reader, short ones too
ADR-0032 let the engineer of a short request be its only reader. An outside reviewer found on 27 December what was wrong with that. The review gate stood as passed though nobody had reviewed, and the security gate said that the change "was read for security with the rest of it", in the same evidence that said "nobody else read it". And requests were sorted by a list of words, which let "Only parents may edit bills" through. Sorting by the change itself would save next to nothing: of seven short changes built that way, six touch stored data, routes or outside input. So all of them are read again. The engineer still tries to break its own work first. This costs more than what was measured for ADR-0032, and the unseen test has to be run again before anything is said about this way.

### ADR-0034 The engineer may object, with the owner's own files as evidence
On 27 December a correct change to a real repository was refused ten times and then given up, after 2,406 seconds and $5.32. The owner's commits had moved the project to a new major version in which `onError` is called differently. The contract, written before that, still had the old form, and so had the hidden check. The engineer named the migration guide and an existing test each time. Nobody who decides could see that: the referee is given the contract as its only authority, on purpose.

Now an engineer who works on an existing repository can call `object` (`factory/objections.ts`) and name files. They are read from the owner's last commit, never from the workspace, so nothing the engineer wrote can speak for them. The referee gets them with the objection, marked as coming from a party. Where they show that the contract describes an older state, the verdict is `outdated`: it corrects those passages, the check is written again from the corrected contract, and the owner sees the correction in the history. Without such files that verdict is refused.

What is given up: the referee sees a little of the repository now, chosen by the engineer. What it sees is the owner's. A contract that is out of date without anybody noticing stays so until a change runs into it.

### ADR-0035 Whoever reads a change to an existing repository runs the old version beside the new one
A sealed, blind hunt on 27 December over eight changes to Hono found that ours carried more hidden faults than those of plain Opus (`docs/BENCHMARKS.md`). Most of the difference had worked before the change: a component that no longer updates once a placeholder was shown, a value that is reset. No check knew of it, because nobody had promised it, and the reader only read.

For a repository the owner had already, the reader now gets both versions in a copy of its own, with their packages, and is asked for what worked before and does not now (`compares` in `factory/proving.ts`). It writes a few scripts of many cases and runs them on both. What differs without having been asked for is a fault of medium severity or more, and goes back to the engineer. Products that Ptah made keep the reader they have: there the hunts went the other way.

What it costs: the reader works longer. In return the explanation of how a product is built, which took $0.18 to $0.53 for each change, is made for such a repository only when its owner opens that page. Measured on 28 December: of ten things that earlier changes had broken, it found six and the reader before it none, for $0.28 and 104 seconds more a look. Two new changes hunted blind showed no difference, because nothing had broken in any version (`docs/BENCHMARKS.md`).

A medium finding used to go back only from the first look, so that nobody goes round in circles. In two changes made with this reader that let three breaks land which it had found on a later look, and written down. What worked before and is wrong now therefore goes back on the first three of the four hand-ins (`broke` in the findings, `BROKE_ROUNDS` in `factory/senior.ts`). What is left at the fourth is noted for the owner.

### ADR-0036 A branch holds its own change alone, tried as it is there

Ptah keeps every accepted change of an imported repository on one line of its own, each on top of the one before. A branch cut from that line held everything that was not merged yet. On the first real GitHub repository (28 December) that meant: the pull request for the second issue silently carried the first one, and what a reviewer asked for on the first came back as a third pull request, because something else had come in between.

Now, where other unmerged work lies in between, the commits of this change alone are put on what they belong to (the owner's branch, or the branch of the pull request they answer), that commit is built from clean, and every requirement is tried on it. No model takes part. What belongs only to the other changes may fail there and is not listed. If anything else fails, or git cannot separate the two, the others come along as before; then the pull request names them, and an answer that could not go onto the reviewer's pull request is linked there.

What it costs: one more build and one more run of the checks, only when other unmerged work exists. The same work then exists twice in different commits. When the sent one is merged, the synchronisation tells git that main holds it already (`refs/sent`, merge strategy "ours"), so it is no conflict with what was built on it since. Where the host squashes, its new commit is known by the lines it adds and takes away. `test/alone.test.ts`.

Git calls it a conflict when two changes add lines at the same place, which every pair of changes with tests does. Where a change only added something at one place, that alone is put in (`onlyAdded` in `factory/git.ts`); anything else is not guessed. A wrong guess would have to survive the build, the product's own tests and every requirement.

The same step keeps open pull requests mergeable. When one conflicts with what was merged since, its work is put on the owner's branch as it is now, with what it needs of others that are not merged yet, tried, and pushed as an ordinary merge commit. Nothing is forced, and a branch that somebody else added to is left alone. Merging alone, where the owner allows it, asks about everything the branch carries.
