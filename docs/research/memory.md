# What agents should remember

Read on 25 and 26 December 2026, at the origin, as text of the papers. Only the parts named here were read closely.

| Finding | Source | How strong |
|---|---|---|
| Four existing memory systems, put before a coding agent on 111 real repository tasks: 11 of 12 pairings with a solver did no better than no memory, one was clearly worse. A hand-picked useful experience did help, by 0 to 4.5 points. So good memories exist, and the systems do not find them. | arXiv 2609.23570 | Good. No Claude or GPT model was tested |
| Context files such as AGENTS.md, when a model writes them, slightly lower the share of solved tasks, and every kind makes the agent take more steps. They do not work as an overview of the code. Those written by developers help a little. | arXiv 2602.11988 | Good, four agents |
| Memory kept by kind of step (analyse, edit, …) and searched only within that kind: 4.7 points more solved on average on SWE-bench Verified. Memory of whole tasks misleads when tasks only look alike. | arXiv 2602.21611 | Good, four models, one benchmark |
| Past commits, structured as experience, lifted one model from 68.4 to 77.8 percent on SWE-bench Verified. | arXiv 2603.13258 | One model, by the authors of the method |
| Procedures kept as steps with conditions, and revised after use, beat the same content as text on three benchmarks, for about 18 percent more tokens than no memory. | arXiv 2610.14515 | Not coding tasks |
| The open problem of several agents with one memory is consistency: reading what is no longer true. | arXiv 2603.10062 | A position, no measurement |

## What it means here

1. **No general memory and no written overview of the code.** Both have been measured to cost and not to help.
2. **Each role has its own.** Ours failed at exactly this: of 14 lessons learned on three products nearly all were about writing checks, and they were given to the builder, never to whoever writes checks. The same mistakes came back.
3. **What can be tried is remembered by what was tried.** A check that holds on the current version is the best description there is of how the product is reached and set up. When the version changes and the check loses its proof, it is no longer shown. Nothing has to be cleaned up, and nothing out of date can be read.
4. **Little, and near.** At most three examples and four lessons, chosen by the rare words they share with the request. No model and no index is needed for that.

This is in `src/factory/recall.ts`.

## Not proven yet

Whether it saves time or money, or prevents wrong checks. It will be measured on the series of eight changes: the same requests with the version before it and with this one.
