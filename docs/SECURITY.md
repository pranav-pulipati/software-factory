# Security model

## Principle
**The mind has credentials and no hands. The hands have no credentials.**

| | Agent process | Sandbox |
|---|---|---|
| Provider credentials | yes | no |
| Runs project code | never | yes |
| Files | its own workspace only | workspace, plus read-only system tools |
| Network | model provider | none; package registries on request, through an allowlisting proxy |
| Home directory, SSH keys, tokens | no | not mounted |

A prompt-injected agent can write bad code into its own workspace. It still has to pass checks it cannot see, a secret scan, a dependency audit and a security review.

## Files and products are hostile too
An independent review on 2026-12-24 escaped the first version of this design in three ways and forged a proof. `test/hostile.test.ts` replays those attacks. The rules that came out of it:

- **Git never runs directly on the host.** Configuration in a nested repository can name programs to run, so every git command gets a networkless sandbox holding one repository. Nested repositories are removed from builders' work trees, and reported in the owner's.
- **The host never follows a link that sandboxed code may have made.** Writes go through `writeInside`, reads through `readUntrusted`. Tasks that commit symbolic links or submodules are rejected.
- **The product runs in a jail inside the sandbox.** The harness, the hidden check, the result channel and the front-door socket do not exist there. Programs the harness needs are named by absolute path.
- **One verified commit per task.** Rejected attempts never enter the history of `main`.
- **Proof is recorded only against the current `main`.** If the code moved while it was being checked, the affected proof expires at once.

## What the owner can open
- **Hosts.** A released product has no network. The owner can allow named hosts, reached over HTTPS through the same kind of proxy; addresses on this machine or the local network are refused, and refusals are recorded. Builds, tests and checks never get them.
- **Secrets.** Values are written once and never shown again by the interface, the API or the log. Agents see names only. They lie encrypted with `systemd-creds`, bound to this computer and account, so a copied disk or backup gives nothing away; a new computer or a reinstalled system needs them entered again. While a release runs, its values are in a file in memory (`$XDG_RUNTIME_DIR`), readable by the owner alone and mounted into its sandbox. Anything running as the owner can still have them opened. Where `systemd-creds` is missing they stay in a file only the owner can read, and the Account page says so.
- **The key for the models** (Account) is tried with Anthropic, kept the same way in `keys.json.sealed`, and handed to Claude Code in its environment only. Tested in `test/account.test.ts`.
- **Extensions.** An MCP `command` runs on the host as the owner, with only the variables named for it. Its results are untrusted text. Judging roles get a server only when named.
- **The terminal** runs in the sandbox. It reaches package registries, and a server on `$PORT` answers on a loopback port. The sockets behind that are hidden from the shell.
- **Undo** builds its patch from history, never from the request, and applies all of it or nothing.
- **Pull requests** are the one place where git runs on the host with a repository's own settings, because it needs the owner's credentials. Hooks are off. Settings that take effect on a push, such as `core.sshCommand`, are listed first and need a second press.

## What contents cannot do
- `.gitattributes` in a repository cannot hide a file from the secret scan or a diff, or leave it out of a build: the factory's own attributes win.
- A builder's package cache is separate from the one used for verified builds. What a build with a planted fault writes to the cache is thrown away.
- Proof belongs to the exact wording of a claim. A check written for an earlier wording proves nothing.

## Threats (OWASP Agentic Top 10, 2026)
| Risk | Control | Residual |
|---|---|---|
| ASI01 goal hijack | research is stored as data with sources; the web-reading role has no write or run access | a misleading source can still influence the brief |
| ASI02 tool misuse | tools are granted per role through a token that dies with the run | |
| ASI03 privilege abuse | no agent can approve, merge, deploy or mark proof | |
| ASI04 supply chain | registry allowlist, audit gate (npm audit; OSV for Python, Rust, Go, Ruby, PHP and other npm lock files), SBOM. Manifests are read from the commit in every folder; one that cannot be audited is a finding | a malicious package not yet reported |
| ASI05 code execution | bubblewrap, no network, resource limits | kernel vulnerabilities (shared kernel); a product shares the network namespace of its harness, so it can reach the test browser's local ports |
| ASI06 memory poisoning | lessons are per project; global promotion needs the owner | |
| ASI08 cascading failure | bounded attempts, then escalation | |
| ASI09 misplaced trust | the interface shows executed evidence, not agent statements | |

## Local API
Loopback only, with `Host` and `Origin` checks. People besides the owner have a key each, of which only a hash is kept, and one of three rights; a route that no right names is the owner's, new ones included (`src/server/people.ts`). Somebody who may ask for work can have code run in the sandbox and spend the owner's allowance, and what is safe is released without another word if the owner's process says so. The token travels in a header, never a cookie: cookies ignore ports, so a deployed product on another local port would otherwise receive it. Prototypes render in an opaque-origin iframe.

Recordings of checks are written inside the sandbox by code that has met the product. They are taken apart on the host and put together again: known kinds of step, short texts, and pictures only if they are real JPEG files of limited size, read without following links.

The door used for pointing at a running product is a separate loopback port. It adds one script to pages and sets `frame-ancestors` to the control centre alone.

## Always needs the owner
Spending, external accounts, publishing or pushing outside this machine, deleting data, promoting lessons across projects.
