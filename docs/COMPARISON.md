# Beside other tools

Written 27 December 2026. What is said of Orca comes from [its README](https://github.com/stablyai/orca) on that day; it was read and not run. What is said of plain Claude Code was measured, see [BENCHMARKS](BENCHMARKS.md).

## What each one is

- **Plain Claude Code**: one agent that you talk to. It writes, tests and tells you that it is done.
- **Orca**: a place for many such agents. Each has a git worktree, you see all of them, read their diffs, comment on lines, and answer from a phone. The agents are the ones you bring, so the code is as good as theirs.
- **Ptah**: you say what should be true. One engineer builds it, others who do not see the work write hidden tests, somebody else reads every change, and it reaches you only when all of that holds. The tests stay and are run again for every later change.

## Where Orca is ahead

| | Orca | Ptah |
|---|---|---|
| Agents | any that runs in a terminal | Claude Code; other models through an API, not proven |
| Systems | macOS, Windows, Linux | one Linux machine |
| Other machines | SSH, its own server, cloud | none; products can be deployed to a server |
| Phone | apps for iOS and Android | the same page in the phone's browser |
| Slack, Linear, Jira | yes | no |
| GitHub | in use | built, tried against a stand-in only |
| Working by hand with an agent | its main purpose: chat, terminal, split panes | messages to the engineer, a terminal and your own editor beside it |
| Use | public, released often | used by its makers only |

## Where Ptah does something else

Orca's README describes nothing of this kind; an agent in it can of course be asked to do parts of it.

- Requirements in plain words, each with a test that its builder never saw, and a record of when it last held and on which commit.
- An engineer cannot pass its own work: acceptance is decided outside its session, on a clean build.
- Faults are planted in the product to see whether the tests notice.
- It runs what it builds, notices when it breaks, repairs it, and can go back a version.
- What was found once is kept, and given to the next engineer who touches the same place.

## When to use which

- Exploring, prototyping, or shaping something by talking: a plain agent, or Orca for several of them.
- A change that you can describe and do not want to check yourself, work beside other work, and products that should stay up: Ptah.
- Both: `claude mcp add ptah -- ptah mcp` lets the agent you talk to hand such a change over and tell you when it is ready.

What Ptah costs for its checking is measured in [BENCHMARKS](BENCHMARKS.md), against plain Claude Code with the same model on a subscription; at the price of an API key the difference is larger.

- Short requests to an app: 44% more time and 27% more money, for fewer faults (1 high and 6 low against 13 medium and 11 low).
- Expert fixes in a library that are spelled out: four fixes with 12% more time and 15% more money, six later ones with 9% more time up to nearly seven times as much, and 38% to 357% more money. The maintainers' tests saw no difference in the finished versions, two first runs of Ptah gave up, and a blind hunt found **more** hidden faults in Ptah's versions than in plain Claude Code's. For such fixes a plain agent is the better choice today. A reader that runs the old version beside the new one was added since. On three unseen fixes in Fastify Ptah then broke nothing that had worked before, where plain Claude Code broke two small things, for 3.1 times the time and 2.3 times the money.
