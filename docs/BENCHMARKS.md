# How the factory is measured

The question is whether someone gets better software with less of their own effort than with what they use today. A benchmark is only a stand-in for that. When a change helps the numbers and not the person, it is not made.

## Against whom
1. Plain Claude Code with Opus, Sonnet and Haiku (running).
2. Other coding agents and harnesses, under the same conditions: same request, same start, same machine, same limits, their own defaults, and no advice from us. Which ones depends on what the owner has access to. **None is measured yet.** Until then nothing may be claimed about them.

## What is measured, in this order
| | How |
|---|---|
| Delivered quality | A sealed check that neither side ever sees, written from the request before any run. Then defects found by people or agents who do not know whose work it is; each counts only when it was reproduced |
| Reliability | How often a run succeeds, and the worst run, not only the best or the average |
| Human effort | Every question, approval, correction and retry a person had to give |
| Cost for each success | Everything spent, failed runs included, divided by what passed |
| Time | From the request to accepted and released |
| Maintainability | Eight changes in a row to the same product: how many break something older, and how time and cost grow |
| Preference | People who build software choose between two results without knowing their origin |

## Rules
- At least three runs for each side before a difference is called one. One run is an anecdote and is reported as such.
- Tasks are sealed. Nothing in the factory is tuned on their results and then measured with them again as if they were new. The last set (h1 to h3) is written when the version is final, and run once.
- Every run is reported, lost and broken ones too. A wrong judge is corrected for all sides at once and noted.
- A check that was found through one side's own review favours that side, and that is said wherever it is used.
- Judges do not come from the model that did the work, where that can be avoided. Programs decide before models do, and models before nobody.

## What is known
Single runs so far, so: anecdotes. The numbers are in `STATUS.md`.

### Low against medium effort for the builder (25 December)
Opus in both, everything else equal, judged by checks that neither saw. One run a side.

| Change | Low | Medium |
|---|---|---|
| s1, small | 16 of 16, 88 s, $0.45 | 16 of 16, 92 s, $0.46 |
| s4, small | 17 of 17, 115 s, $0.84 | 17 of 17, 107 s, $0.82 |

No difference, and so no reason to change anything. Larger changes are being tried.

### The household app, a first version from the same words (24 and 25 December)
One run each, so none of this is settled. Outside checks were written by neither side.

| How | Requirements | Outside checks | Time | Cost |
|---|---|---|---|---|
| Plain Opus | none written | 52 of 52 | 1,289 s | $5.81 |
| Ptah v4, planner and builders | all | not comparable | | $18.93 |
| Ptah v5 | all | 50 of 50 | 1,758 s | $11.74 |
| Ptah v7, two engineers | all | | | $18.15 |
| Ptah v8, one engineer | 24 of 24 | 49 of 50 | 1,362 s | $7.19 |

The one refusal in v8: a stranger who tries to add something is refused, with another status than the check expected. The rule for v4 and v5 had been that any refusal counts, so by that rule it would hold; it has not been run again.

### Fastify, changes its maintainers made (26 December)
The code before the change, the same request for both sides, judged by the maintainers' own tests. A public project, so the model may know the change. One run each unless said.

| Task | Plain Opus | Ptah |
|---|---|---|
| 7155 | 10 of 10, 133 s and 167 s, $0.66 and $0.51 | 10 of 10, 197 s and 195 s, $0.68 and $1.60 |
| 7132 | 28 of 28, 125 s, $0.84 | 28 of 28, 319 s, $2.11 |
| 7095 | 58 of 58, 191 s, $1.20 | 58 of 58, 200 s, $1.57 |
| 7121 | 8 of 8, 128 s, $0.85 | 8 of 8, 139 s, $1.06 |
| 7389 | 39 of 39, 217 s, $1.30 | 39 of 39, 200 s, $1.56 |

The last three were run after the review was moved beside the engineer's own trying and the second review was gone, one after another with nothing else running. In 7121 two older tests of the project fail on both sides, and did before the change.

Learning the repository came before, once: 707 s and $1.53, later 361 to 583 s and $1.04 to $1.52. In 7155 (the second run) and 7132 about 90 s and $0.87 went into a second review that an old fault caused; that is corrected, and not measured again. In 7132 Ptah's reader found that media types with capitals or parameters would answer 500; plain Opus's change and the maintainers' own have that fault. It was found through our own review, which favours us.

### Eight changes in a row to one job queue (26 December)
Plain Opus made all eight: 247 of 247 checks after the last, 302 to 679 s and $1.92 to $3.06 a step. Ptah's series is not complete; the steps that count (3 and 2 of them, in two tries) broke nothing. Steps were void through a mistake in our set-up and through a usage limit. No advantage in quality is shown.

### Requests of one sentence to the household app (26 December)
Expectations sealed before the first run, each judge before the results it judged. Written by whoever builds Ptah. One run each.

| Request | Plain Opus | Ptah |
|---|---|---|
| A flatmate without an account | 16 of 17, 274 s, $1.75 | 14 of 17, 369 s, $2.35 |
| The same, after a change made because of it | | 16 of 17, 342 s, $2.49 |
| A photo of the receipt | 12 of 12, 311 s, $2.12 | 12 of 12, 484 s, $2.90 |
| Other money on holiday | 15 of 15, 299 s, $2.49 | 15 of 15, 499 s, $3.08 |

How Ptah weighs short requests was changed after the first and before the other two. In the third, plain Opus's version stands still for 1.4 s on one request of 60 KB with a long exchange rate, Ptah's for 3 ms; we looked for it because our own reader had found the like in our own work.

### Blind hunt for faults that nobody listed (26 December)
One fresh session of Opus for each finished pair. It was not told who made which version, had to look as hard at both, and a fault counted only with a script that shows it; every script was run again by us on both versions and on the code before. Rules, prompt and program were sealed before the first hunt.

| Pair | Only in plain Opus's | Only in Ptah's | In both |
|---|---|---|---|
| Flatmate, first Ptah run | none | 1 high | 1 low |
| Flatmate, second Ptah run | none | 1 medium | 1 low |
| Receipt photo | none | 1 medium | none |
| Holiday money | 1 low | 1 medium | none |
| Fastify 7155 | none | none | none |
| Fastify 7132 | 1 medium, 2 low | 1 low | 1 medium |
| Fastify 7095 | 1 medium | none | 1 high, 1 medium |
| Fastify 7121 | 1 low | none | none |
| Fastify 7389 | none | 1 medium | none |

Over the eight pairs with the later flatmate run: 6 faults only in plain Opus's versions (2 medium, 4 low), 5 only in Ptah's (4 medium, 1 low), 4 in both. **Ptah does not ship fewer faults than plain Opus.** On Fastify it does better (5 against 2), on the short requests to the app worse (1 against 3). Limits: one hunt a pair, all three are the same model, and severity is the hunter's word.

### Three new one-sentence requests, after ADR-0031 (26 December): lost
Sealed before any run (`vague/ROUND2.md`), one run a side, Ptah at `fa9f7d5`, judged only by the blind hunt with its rules unchanged.

| Request | Plain Opus | Ptah | Only in plain Opus's | Only in Ptah's | In both |
|---|---|---|---|---|---|
| Remind me to settle up | 144 s, $1.10 | 437 s, $2.62 | 2 low | 1 medium, 1 low | none |
| A couple sharing one wallet | 443 s, $2.86 | 482 s, $3.35 | 1 medium, 1 low | 1 high | 1 low |
| Rent when somebody moves | 374 s, $2.64 | 836 s, $5.26 | 1 high, 1 medium, 1 low | 1 high, 1 medium, 2 low | 1 medium |
| Together | 961 s, $6.60 | 1,755 s, $11.23 | 7 (1 high, 2 medium) | 7 (2 high, 2 medium) | 2 |

**Ptah took 83% longer, cost 70% more, and had as many faults of its own as plain Opus.** Its engineer called `settle` after 142, 144 and 321 seconds, nearly all of it thinking. On the rent request that was past the limit of three minutes, so the promises were made from the request alone after all. In the shared wallet the high fault was settled by the engineer itself: a wallet counts at once, without the other person agreeing. Limits: one run a side, one hunt a pair, one model for all; and Ptah without the step was not run on these requests, so what the step alone costs is not known from this table.

The reminder request was run once more on `add63f1`, which lacks the step: 539 s, $3.71. **So the step is not what made Ptah slow there**; its engineer alone took 426 s. One run each, so the difference between the two versions of Ptah may be chance.

### Finding a better way for short requests (26 December)
Six ways were tried on the same three requests, one run each, judged by the same blind hunt. The requests were known by then, so this chose a direction and proves nothing. Plain Opus is one set of versions throughout; the hunts found between 5 and 7 faults of its own in them, which shows how far one hunt can be off.

| Way | Time | Cost | Own faults, ours / plain's |
|---|---|---|---|
| Before (`fa9f7d5`) | 1,755 s | $11.23 | 7 / 7 |
| Little advice | 1,015 s | $7.05 | 11 / 5 |
| Little advice, reader runs things | 1,765 s | $10.84 | 8 / 7 |
| The same, engineer settles the meaning | 1,370 s | $9.54 | 6 / 5 |
| The same, no reader, engineer attacks its own work | 1,621 s | $8.39 | 9 / 5 |
| Plain Opus | 961 s | $6.60 | |

One more was stopped before it gave a result. In the last way the rent request (827 s, 6 of the 9) ran into a limit: the promises were guessed from the bare request because the engineer settled after 219 s and the wait ended at 180. The limit is 480 s since, and that request has not been run again.

### Four requests nobody here had seen (26 December): fewer faults, too dear
Sealed before any run (`vague/UNSEEN.md`): 16 requests written by Sonnet from the README of the app, four drawn by hash. Ptah at `abb2110` with little advice and the engineer attacking its own work. The rule: no more faults of its own than plain Opus, and at most 15% dearer.

| Request | Plain Opus | Ptah | Only in plain Opus's | Only in Ptah's | In both |
|---|---|---|---|---|---|
| A dark version | 121 s, $1.07 | 264 s, $1.51 | 1 medium | none | none |
| Warn about unusual bills | 184 s, $1.52 | 332 s, $1.84 | 3 medium, 2 low | none | 1 medium, 2 low |
| A place to argue about an expense | 165 s, $1.56 | 325 s, $2.23 | 1 medium | 2 low | none |
| Together | 470 s, $4.15 | 921 s, $5.58 | 7 (5 medium) | 2 (0 medium) | 3 |
| "Can I tell it when I'm not home?" | 26 s, $0.48, only answered | 408 s, $2.44 | not built | 1 medium, 1 low | |

**Won on faults, lost on cost: 34% dearer and 96% longer on the three that both built.** The fourth is no fair pair: plain Opus took it for a question, answered it well and offered to build it. Asked again with a clear yes, outside the sealed test, it took 398 s and $2.65. Ptah's time holds the independent checks and the release. Limits: one run a side, one hunt a pair, one app, one model for all.

That second try was hunted too: Ptah's version had no fault of its own, plain Opus's 1 low, both 1 medium and 1 low; 408 s and $2.44 against 398 s and $2.65.

**The cost of plain Claude Code is overstated in every comparison above for whoever pays by API key** (found 27 December). On a subscription it keeps what it reads for an hour, which list prices put at $8 per million tokens for Opus 5.6; with an API key it keeps it for five minutes, at $5. Ptah always asks for five minutes. All runs were made on a subscription. At the five-minute rate, plain Opus's six finished unseen runs (7, 8, 10, 11, 12, 14) cost $8.09 and not $10.35. Ptah's cost $15.01: 85% more, and not 45%. The setting `promptCacheTtl` gives a subscriber the same rate. From here on both figures are given.

### The next four, with an independent reader again (27 December, `11264c4`)
Same rules, written beforehand (`vague/UNSEEN2.md`): using it away from home, larger writing, bank details, a spreadsheet of the year. Ptah 1,783 s and $11.75, plain Opus 1,201 s and $8.95 ($7.05 at the rate of an API key). Faults of its own: Ptah 1 high and 2 low, plain Opus 5 medium and 2 low. **Not won**: 31% dearer where 15% was allowed, and the only high fault is Ptah's (away from home it works only after a certificate is installed on each phone, which the home page does not say). One plain run was cut off by a usage limit and two hunts broke off; they were done again from the start, and the first attempts are kept.

### An engineer that builds only what the request would fail without: rejected (27 December)
Three known requests (7, 10, 14) at `060a96c` with `FACTORY_SHORT=small`: 538 s and $3.84, against 853 s and $5.56 for the way that is live and 438 s and $3.46 for plain Opus. By the rule written beforehand it fails: its hunts found 2 low faults of its own and none of plain Opus's. The same plain Opus code had shown faults to an earlier hunt, so one hunt sees only part. `hunt/pool.mjs` therefore tries every fault that any hunt proved on every version. Of seven: plain Opus has 3 medium and 1 low, the live way 3 low, the leaner one 3 medium and 3 low, with two scripts that could not run on it. What it saved was what made Ptah better. The four requests sealed for it (`UNSEEN3.md`) were not run.

### Generous with the need, sparing with the code: no gain (27 December)
The same three known requests at `99dab68` with `FACTORY_SHORT=need`. Dark version 263 s and $1.75, comments 326 s and $2.16, against 264 s and $1.51, and 325 s and $2.23 for the live way: no saving. The spreadsheet was given up after 861 s and $3.23. Its promises contradicted themselves about usernames, a referee had ruled, and the reader, who was not told, asked for the opposite until the four tries were used up. A reader is told of every ruling since (`test/senior.test.ts`). The way stays off.

### The last four of the draw, two hunts a pair: won on quality, lost on cost (27 December, `7fcb08b`)
Rules written beforehand (`vague/UNSEEN4.md`): paying in francs, finding old expenses, where the money goes, a nudge on the phone. Every fault either hunt proved was tried on both versions. Faults of its own: **Ptah 2 low, plain Opus 3 medium and 6 low**; both share 2 low. Ptah 1,311 s and $9.54, plain Opus 1,002 s and $7.40 ($5.92 at the rate of an API key): 29% dearer (61%), where 15% was allowed, and 31% slower.

**All twelve requests of the draw together**, request 9 with plain Opus's second try: faults of its own, Ptah 1 high and 6 low, plain Opus 13 medium and 11 low. Ptah 4,423 s and $29.31, plain Opus 3,071 s and $23.15: 27% dearer, 44% slower. What this does not show: it is one app, one run a side; the hunters are the same model as both builders; the first four were built without an independent reader and hunted once, as were the second four; and the makers of Ptah set up the test.

### Hono, four fixes its maintainers made, two rounds of three (27 December, `0d99d66`): as correct, slower and dearer
Plan, requests and judge were sealed before any run (`factory-comparison/real2`). The judge is the whole suite, about 5,000 tests, and the maintainers' tests for each fix. **No run of either side failed any.**

| | Ptah | Plain Opus | Plain, at the API rate |
|---|---|---|---|
| Round 1 | 1,521 s, $7.40 | 1,725 s, $7.57 | $6.11 |
| Round 2 | 2,173 s, $8.71 | 1,574 s, $6.47 | $5.34 |
| Both | 3,694 s, $16.11 | 3,299 s, $14.05 | $11.45 |

**Ptah took 12% more time and cost 15% more, 41% more at the API rate.** The first round alone had looked level; the second was clearly worse. Taking a repository in is apart: 537 to 824 s and $1.39 to $1.53, once. A few short tests of ours ran beside round 2 and may have disturbed its times a little.

The plan asked for three rounds. The third was not run on this version, because the records of the first two showed a fault that made Ptah slower: the plain side had the packages in place, and Ptah installed them again two to five times for each change, 24 to 29 s each time. It did not reuse packages in any repository of several packages, or where pnpm runs through npx. Since `1118828` it does (28.6 s became 1.1 s, Hono's own tests passing both times). What that does to a whole change is not measured yet.

**What the tests do not see.** Every fault that Ptah's own reader had found in these runs was tried afterwards on all finished versions and on the maintainers' solution (`real2/replay`). The cases come from Ptah's side, so they lean its way, and count as examples and not as a score.
- *Signals* (346281e8, one user's data shown to another): in a module that is first loaded during a render, both plain versions and the maintainers' own fix still show the value of one request to the next. Neither Ptah version does. One Ptah version still shows it to a request that runs at the same moment, as do both plain ones, and in runtimes without AsyncLocalStorage it loses a value inside Suspense, which the plain ones do not.
- *Routers* (009db6b3): no lead for Ptah. Asked through an app whether a guard can be passed by, both Ptah versions and one plain version have such paths; the other plain version has none in these cases. Ptah's second version and the first plain one each brought in the same new one, a guard on a path with literal braces, and Ptah's reader did not see it.

The version before (`7fcb08b`) could not do it reliably: of three intakes one succeeded, one failed and one was stopped, because Hono pins a pnpm that the sandbox could not fetch. Fixed before the first trial and recorded in `AMENDED.md`.

### Hono, ten changes its maintainers made (26 and 27 December)
The code before each change, the same request for both sides, judged by the maintainers' own tests, which neither side saw. Four changes with two runs a side (real2), six with one, on one repository that Ptah had taken in and kept (real3). API prices.

| Change | Ptah | Plain Opus |
|---|---|---|
| real2, four changes, two runs each | no test failed, 3,694 s, $16.11 | no test failed, 3,299 s, $14.05 |
| 6cbe361b | no test failed, 527 s, $2.53 | no test failed, 456 s, $1.82 |
| 0d43a747 | no test failed, 331 s, $1.95 | no test failed, 304 s, $1.19 |
| fb48e2b2 | no test failed, 513 s, $2.00 | no test failed, 280 s, $0.77 |
| 64a1d5a9 | no test failed, 566 s, $2.24 | no test failed, 84 s, $0.49 |
| 466f7795 | **first run gave up**, 1,161 s, $4.09; repeated on a corrected version: no test failed, 1,095 s, $2.63 | no test failed, 504 s, $1.91 |
| 0ce87717 | **first run gave up**, 2,406 s, $5.32; repeated on a corrected version: 5 tests failed, $2.21, time not valid (the computer slept) | the same 5 tests failed, 306 s, $1.20 |

Taking the repository in cost $1.22 and 354 s more, once. **On changes like these plain Opus is faster and cheaper, and Ptah is no more correct.** Known distortions: resetting the checkout between changes undid Ptah's earlier work in 0d43a747 and fb48e2b2, which it then partly did again, and small jobs ran at the same time.

**Hidden faults (hunt3).** The plan was sealed before any hunt. For eight of the ten changes, in an order fixed beforehand, one fresh Opus session got the request, the code before and every finished version under neutral names, and had to show each fault with a script, which we ran again on all versions. Two changes (d07b2c12, 24f5adac) were not hunted, for want of usage. Faults per side, as means over its versions, added up:

| | high | medium | low | of these, had worked before |
|---|---|---|---|---|
| Ptah | 1.5 | 5 | 9 | 1 high, 2.5 medium, 3 low |
| Plain Opus | 0 | 4.5 | 7 | 0 high, 0.5 medium, 1 low |
| The maintainers' own change | 5 | 19 | 19 | 0 high, 7 medium, 5 low |

**A loss for Ptah**, and the opposite of what twelve short requests to a household app had shown (one high and six low against thirteen medium and eleven low). The hunter is the same model as the builders, there was one hunt a change, and the numbers are small. ADR-0035 is the answer to it, measured below.

### Does running the old version beside the new one help? (28 December)
Both plans were sealed before the first run.

**On two changes that were left over from hunt3** (d07b2c12, 24f5adac), made once more with the new reader and hunted blind: **no gain seen**. No version of either side had broken anything that worked before, so there was nothing to catch. Ptah with the new reader had 1 medium fault over both, Ptah before it 0.5 low on average, plain Opus 0.5 low on average, the maintainers 1 high, 2 medium and 5 low. The two cost $2.61 and $1.34 (499 s and 260 s), against $1.14 and $1.03 on average before (273 s and 200 s); $1.04 of the first went to a security reader and a referee that the earlier runs may not have needed.

**On the seven versions in which Ptah had broken something that worked** (ten places, each with a script that shows it), read once by each reader:

| | found, of ten | of the 1 high and 4 medium | of the 5 low | cost, all seven | mean time |
|---|---|---|---|---|---|
| Reads only (before) | 0 | 0 | 0 | $3.38 | 79 s |
| Runs old beside new (ADR-0035) | **6** | **4** | 2 | $5.31 | 183 s |

What this does not show: these versions are in the test because the old reader had missed the faults once, which favours the new one. Its author knew the faults, though its instructions name none. The findings were matched by the maker of Ptah with the names covered, but the new reader's style gives it away. Both readers also reported two deleted `.gitkeep` files, which the set-up of the test had caused; they are left out. A finding goes back to the engineer; whether the corrected change then has fewer faults than plain Opus's is not measured.

**Two of those changes made again** (346281e8, 009db6b3, one run each on 90bb068, plan sealed), and hunted blind over all versions. All tests of the maintainers pass. Faults over both changes, as means per version:

| | high | medium | low | of these, had worked before | cost |
|---|---|---|---|---|---|
| Ptah with that reader | 1 | 3 | 2 | 3 medium | $10.17 |
| Ptah before it | 0.5 | 5.5 | 2.5 | 3 medium, 0.5 low | $5.88 |
| Plain Opus | 0.5 | 4.5 | 3.5 | 1.5 medium, 0.5 low | $5.05 |

Fewer faults than plain Opus in all, more that had worked before, and twice the price. The records showed why: the reader had found three such breaks on a later look, and a finding of medium severity then went back only from the first look. That was corrected (006d6d1).

### A second repository: Fastify, three fixes nobody here had seen (28 December)
Plan sealed first: three `fix` commits since June, drawn in a fixed order (one passed over because its tests call internal functions), one run a side, the maintainers' tests, the whole suite, and one blind hunt a fix. Ptah at 006d6d1, plain Claude Code with Opus 5.6.

| Fix | Ptah | Plain Opus | Maintainers' tests | Faults found, Ptah | Faults found, plain Opus |
|---|---|---|---|---|---|
| cc8d9a3c | 157 s, $1.17 | 64 s, $0.45 | both pass all | none | none |
| 2bf4265b | 913 s, $2.58 | 295 s, $1.26 | both pass all | 1 low | 1 low, which worked before |
| 7299a57d | 507 s, $1.74 | 145 s, $0.73 | both pass all | 2 low | 3 low, one of which worked before |
| **Together** | **1,577 s, $5.49** | **504 s, $2.43** | equal | **3 low, none that worked before** | **4 low, 2 that worked before** |

The maintainers' own versions had 2 high, 2 medium and 3 low. All first runs finished. By the rule set beforehand (no more failed tests, no more high faults, fewer faults in all and among those that had worked before) **Ptah did better, by a small margin**: one low fault in all and two breaks. It took **3.1 times as long and cost 2.3 times as much**, and taking the repository in cost $3.57 and 1,080 s more, since each fix began from its own state. Three fixes with one run a side show a direction and prove nothing. The hunter is the same model as the builders, and the makers of Ptah wrote the requests.

**The same three fixes again, Ptah's side only (28 December).** The reader's hanging scripts were cut short, what it saw go wrong now goes back up to three times, and a lost connection no longer ends work. The fixes were no longer unseen, so this measures time and cost and is no new comparison of quality.

| Fix | First round | Second | Third | Plain Opus, first round |
|---|---|---|---|---|
| cc8d9a3c | 157 s, $1.17 | 94 s, $0.91 | | 64 s, $0.45 |
| 2bf4265b | 913 s, $2.58 | **lost**, the network was gone; $1.99 spent | 664 s, $2.83 | 295 s, $1.26 |
| 7299a57d | 507 s, $1.74 | **lost**, for the same reason | 898 s, $2.72 | 145 s, $0.73 |

**Together it did not get faster or cheaper**: 1,656 s and $6.46 with the two lost runs left out, against 1,577 s and $5.49 before, and 504 s and $2.43 for plain Opus. The time saved on hanging scripts went into more rounds of correction. In the last fix three corrections in a row each broke another rare case. Since then a finding that comes after the hand-in goes back at once, the reader has to account for every difference it printed on its first look, and a correction that breaks something sends its maker back to a smaller way instead of another patch. What that does is not measured yet.

**A fourth round (28 December, 4efb17c).** The reader's cases stay, and whoever corrects the work can run them before handing in again. One run each, the same rules as before.

| Fix | Third | Fourth | Looks of the reader, third and fourth | Plain Opus, first round |
|---|---|---|---|---|
| 2bf4265b | 664 s, $2.83 | 590 s, $3.31 | 4 and 4 | 295 s, $1.26 |
| 7299a57d | 898 s, $2.72 | 675 s, $2.21 | 4 and 2 | 145 s, $0.73 |
| **Both** | **1,562 s, $5.54** | **1,265 s, $5.52** | 8 and 6 | **440 s, $1.98** |

Both pass all of the maintainers' tests (8 and 19), and the two failures in Fastify's own suite are the ones of the original. **A fifth less time, and no less money.** Against plain Opus it is still 2.9 times the time and 2.8 times the money. In 2bf4265b two readers read the whole change beside each other, because tests that passed after a hand-in was sent back began an early look while the look at that hand-in still went on. That cost about $0.61 and is corrected since (`test/one-reader.test.ts`); what it saves is not measured yet. With one run each, chance may be a good part of any difference here.

**What the rounds were for.** The faults that the reader reported in 2bf4265b, with an ordinary reply and a good trailer beside them, replayed on all four versions with one script (`real4/reviewers-cases.mjs`, a reply of 1 MiB over HTTP/2):

| After `reply.send(big)` the handler also | Before | The maintainers' fix | Plain Opus | Ptah |
|---|---|---|---|---|
| nothing | whole | whole | whole | whole |
| ends the raw response | whole | **64 KiB of 1 MiB** | **64 KiB of 1 MiB** | whole |
| ends the raw stream | whole | **64 KiB of 1 MiB** | **64 KiB of 1 MiB** | whole |
| closes the raw stream | whole | **64 KiB, and the server cannot close any more** | **64 KiB, and the server cannot close any more** | whole |
| set a trailer | process error | process error | whole | whole |
| set one bad and one good trailer | process error | process error | whole | whole |

So three things that worked before are broken in plain Opus's fix and in the one that was released, and not in Ptah's. These cases were picked by Ptah's own reader, so they show what its rounds bought here and are no measure of who makes fewer faults in general. No test of either suite finds them.
