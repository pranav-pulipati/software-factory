# Factory

A local software engineering environment in which you describe a product and the factory takes responsibility for making it real. You read what the product does as plain statements, and see which of them are proven.

An editor with agents gives you code to read. The factory gives you statements that were tried: every claim has a check written by an agent that never saw the code, run against a clean build of the exact commit. Change the code and the proof expires until it is run again.

- **Point at anything in the running product** and say what should be different.
- **Existing repositories stay yours.** It works on a copy and hands you a branch or a pull request.
- **The checks are checked.** It plants faults in a copy of your product, sees which go unnoticed, and strengthens the checks that missed them.
- **It keeps running.** Releases are watched, roll back by themselves when they do not start, and leave with a handover that does not need the factory.
- **Agents are contained.** They have no network, no access to your files or keys, and cannot approve, merge or release.
- You can still do it by hand: editor, search, terminal, diffs, review comments, undo.

What real models have done with it so far, with times, costs and the comparison it did *not* win, is in [STATUS](docs/STATUS.md); how it compares with Orca and plain Claude Code is in [COMPARISON](docs/COMPARISON.md). It runs on one Linux machine and uses your own Claude Code login.

## Start

```sh
git clone https://github.com/pranav-pulipati/software-factory.git && cd software-factory
npm ci && npm run ui:build
bin/factory doctor     # checks this machine
bin/factory serve      # leave running
bin/factory open       # in another terminal
bin/factory autostart on   # optional: Factory and your live products start when you sign in
```

Needs Node 26, bubblewrap, systemd, Python 3, Brave and a signed-in `claude`.

## On code you already have

```sh
cd ~/code/my-project
factory do "Export to PDF"
```

You see the work as it happens, and what you type goes to the engineer. Ctrl+C leaves it running. It ends with a branch, `factory/export-to-pdf`, the requirements that were tried, what was caught on the way, and the files to read first. The first request in a repository also reads and tries what it does today, once.

Changed your mind about a finished change? `factory take-back` takes it out whole: its commits, the requirements it added and what it wrote into the contract.

Your checkout is never touched. Commits you make in your own editor are taken in and checked. `factory add` only takes a repository in, and `factory change <project> "..."` starts a change without staying.

### From Claude Code, or any editor that speaks MCP

```sh
claude mcp add factory -- /path/to/bin/factory mcp
```

Then say it in the conversation: "give this to Factory". Your agent starts the work, follows it, passes on what you add, and reads the result to you, while you two go on with something else. It cannot approve, merge or release anything.

## How it works

1. **Understand.** It asks a few questions, each with a recommended answer, and can research first.
2. **Require.** What the product has to do, in sentences that can each be tried from outside.
3. **Build.** One engineer owns the work to the end. Others, who never see the code, write a hidden test for each requirement.
4. **Look.** Security, code, accessibility and design are reviewed by someone else; bugs are injected to see whether the tests notice. Work reaches `main` only when all of it holds in a clean build.
5. **Decide.** What you wanted to decide yourself waits in one inbox with its evidence, and can be tried on a copy of your data first.
6. **Release and watch.** The verified build runs on your machine or your server, is tried again regularly, and can be rolled back.

*Guided* projects wait for your approval of the blueprint and design. *Autonomous* ones keep going.

Projects live in `~/.local/share/software-factory/projects/`. Each has an ordinary git repository and, after a release, a `handover/` folder that does not need the factory.

## Work on the factory

```sh
npm run check          # types, tests, interface build
FACTORY_LIVE=claude node --test test/agents.test.ts   # one short real session
```

[Charter](docs/CHARTER.md) · [Critique](docs/CRITIQUE.md) · [Architecture](docs/ARCHITECTURE.md) · [Decisions](docs/adr/README.md) · [Security](docs/SECURITY.md) · [Standards](docs/STANDARDS.md) · [API](docs/API.md) · [Extending](docs/EXTENDING.md) · [Roadmap](docs/ROADMAP.md)

## Licence

[MIT](LICENSE)
