# Ptah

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
bin/ptah doctor     # checks this machine
bin/ptah serve      # leave running
bin/ptah open       # in another terminal
bin/ptah autostart on   # optional: Ptah and your live products start when you sign in
```

Needs Node 26, bubblewrap, systemd, Python 3, Brave and a signed-in `claude`.

## On code you already have

```sh
cd ~/code/my-project
ptah do "Export to PDF"
```

You see the work as it happens, and what you type goes to the engineer. Ctrl+C leaves it running. It ends with a branch, `ptah/export-to-pdf`, the requirements that were tried, what was caught on the way, and the files to read first. The first request in a repository also reads and tries what it does today, once.

Changed your mind about a finished change? `ptah take-back` takes it out whole: its commits, the requirements it added and what it wrote into the contract.

Your checkout is never touched. Commits you make in your own editor are taken in and checked. `ptah add` only takes a repository in, and `ptah change <project> "..."` starts a change without staying.

### From GitHub

Connect a project under its Settings, and say what may happen there without you. Then:

- An issue with the label `ptah` becomes a pull request that says what was tried on exactly that commit.
- A reviewer asks for changes, or writes a comment that begins with `/ptah`, and the answer arrives on the same pull request.
- When something else is merged first, the pull request is brought up to date and tried again, without a forced push.
- If you allow it, what is proven merges by itself, except where your rules ask for you.

It uses your own `gh` sign-in. Only people who may change the code are listened to.

### From Claude Code, or any editor that speaks MCP

```sh
claude mcp add ptah -- /path/to/bin/ptah mcp
```

Then say it in the conversation: "give this to Ptah". Your agent starts the work, follows it, passes on what you add, and reads the result to you, while you two go on with something else. It cannot approve, merge or release anything.

## On a server, and with other people

Ptah can live on a Linux server you reach through ssh, so that work goes on while your laptop sleeps. On the server, install it as above and sign in to Claude Code there, then:

```sh
loginctl enable-linger   # services of yours keep running after you sign out
bin/ptah autostart on
```

On your laptop, `bin/ptah open me@server` leads its interface and your products through your own ssh. Nothing is opened to the network. This path is tested piece by piece but has not run on a real server yet (`docs/STATUS.md`).

Under Account you can invite other people. Each has a key of their own and may look, ask for work, or decide. What they do carries their name, and a decision can be given to one of them. They need a sign-in to that computer.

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
