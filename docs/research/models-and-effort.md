# Which model, how hard it thinks, and for what

Read on 25 December 2026. Every source below was read at its origin unless it says otherwise. "Ours" is what we measured.

## What is known

| Finding | Source | How strong |
|---|---|---|
| Opus 5.6, Sonnet 5.6 and Haiku 5.5 all start at medium effort. The advice is to use low where quality holds and more only where the gain is worth it, and to test this again for every model. | Claude docs, "Effort" | The maker's advice, no numbers for our kind of work |
| Models cannot say from the words of a task how hard they should think. Starting at the lowest effort, and going to the top only after an outside check of correctness failed, matched or beat always thinking hard on all eight models and four benchmarks. Median savings 15 to 41 percent. | arXiv 2610.34491 | Strong, but it needs "a reliable external correctness check, which many deployments lack" |
| A strong model that directs a weak one solved 62 percent, the strong one alone 60, the weak one with reviews by the strong one 53, the weak one alone 51. Directing matters more than reviewing. | arXiv 2603.26458, 200 tasks | Good; two points between the first two are within chance |
| Choosing a model without measurements does little better than chance. With each model's results at hand the choice improved by 15 percent. | arXiv 2606.22902 | Good |
| Choose by kind of task and difficulty: the cheapest that clears a floor of quality, one step up on failure, and count cost per finished task. | arXiv 2608.08528 | A method; its numbers are from other tasks |
| Over 973 real threads, a router cut the median cost by 64 percent, with as many merged pull requests (29.2 against 27.3 percent, p = 0.49). | LangChain's report | Real work, by the maker of the router |
| On a 25-task slice Opus gained nothing from more effort at 2.4 to 4.5 times the cost, while Sonnet did. | arXiv 2607.02436 | Weak here: only a summary was read, and the slice is small |

## What it means for the factory

The missing piece in the strongest result, an outside check of correctness, is what the factory is built around: the checks are written by someone who never sees the code.

1. The same intelligence as plain Opus stays where decisions are made: planning, building, reading, judging. Opus works at lower effort only where our own trials show the same quality.
2. Effort goes up on evidence, not on a guess: when a hidden check or the senior reader sends work back.
3. Smaller models get parts that an Opus engineer has already settled, and roles where they were as good in an exam (writing checks: Sonnet 47 of 56, Opus 46 of 56, at under half the cost).
4. A change of effort within a conversation should not throw away what is cached.

## Ours so far

- Claude Code 2.1.358 takes a new effort level in a running session (`apply_flag_settings`), and the cache survives: 5,168 of 5,168 tokens were read again.
- Whether that really changes how much is thought is **not shown**. Over six questions and two sessions a side, the last three questions took 624 and 579 tokens at low, 613 and 695 after a switch from low to high, 734 and 726 at high. All 36 answers were right, so the questions were too easy to tell.
- Opus as the builder at low and at medium effort, everything else equal, judged by checks neither saw. Results are added to [BENCHMARKS.md](../BENCHMARKS.md) as they come. Two small changes are one run a side and show no difference: s1 88 s and $0.45 against 92 s and $0.46, s4 115 s and $0.84 against 107 s and $0.82, everything right in all four.

## Not proven yet

Whether low effort holds on large work, and whether starting low and going up beats medium throughout. Until then the builder stays at medium.
