# Local API

`http://127.0.0.1:4600`. JSON. Every `/api` request needs `Authorization: Bearer <token>`. The interface receives the
token in the URL fragment (`/#token=...`), stores it in `localStorage` and removes it from the address bar.
Errors are `{ "error": "plain sentence" }` with a 4xx or 5xx status. Types are in `src/kernel/types.ts`.

| Method and path | Body | Returns |
|---|---|---|
| GET `/api/state` | | `StateView` |
| GET `/api/stream?project=ID&after=SEQ` | | newline-delimited `FactoryEvent`, held open (use `fetch`; no `project` = all projects). A `{"type":"ping"}` line every 15 s |
| GET `/api/work` | | every agent at work and who it works for |
| GET `/api/inbox` | | `Ask[]`: every decision that waits for the owner, over all products, each with choices, a recommendation and the `doubts` that are still open |
| POST `/api/projects/:id/settle` | `{id, choice, text?}` | settles one of them |
| GET `/api/practice` | | how work is done here: each station with its times, costs, models and what it caught; policy and rules; `ways`, the versions of the owner's own steps, and `looked`, what those steps saw |
| PUT `/api/way` | `{steps?: OwnStep[], policy?: Policy}` | the owner's own steps (at most six) as a new version, and where they are asked |
| POST `/api/way/draft` | `{text, steps?, policy?}` | a wish in plain words as a `WayDraft`; nothing holds before it is put |
| GET `/api/time` | | `OverTime`: all products side by side in time, and what every day brought |
| GET `/api/account` | | `Account`: how the models are paid for and what was used today and this month. Never the key, only its last four characters |
| GET, POST `/api/people` | `{name, may: 'look' \| 'ask' \| 'decide'}` | the people besides the owner; inviting gives `{people, key}`, and the key is told this once. Owner only |
| PUT, DELETE `/api/people/:id` | `{may}` | changes what somebody may do, or takes their key away; what they have open ends at once |
| PUT `/api/projects/:id/assign` | `{id, to}`, a person's id, `owner` or null | says whose decision it is. Anybody who may decide still can |
| GET, PUT `/api/connections` | `{linear?, messages?}`, empty to remove | a Linear key and an address for messages (Slack, Discord, ntfy, or any that takes JSON). Each is tried before it is kept, encrypted, and never told again |
| PUT `/api/account/awake` | `{on}` | `Account`. While agents work and it is plugged in, this computer does not go to sleep by itself |
| PUT `/api/account/limits` | `{ day, work }`, dollars at list prices or null | `Account`. Nobody new begins once a limit is reached; what is under way is finished with its tests. Raising it wakes what waited |
| PUT `/api/account/key` | `{ key }`, empty to remove it | `Account`. The key is tried with Anthropic first, and kept encrypted where the system can |
| GET `/api/ready` | | `Fitness[]`: what this computer needs before the factory can work, and what to do about what is missing |
| GET `/api/expected` | | what a first version and a change usually cost and take here, from finished work; null with fewer than three |
| GET `/api/practice/:station` | | one step: its roles with model and instructions, and every wording the owner gave it with what was done under it |
| PUT `/api/practice/:station` | `{text}` | the owner's words for that step from now on; empty takes them away. `release` has none |
| PUT `/api/policy` | `{questions, plan, design, release: {[harm]: 'always' \| 'proven' \| 'ask'}}` | where the owner wants to be asked |
| GET `/api/projects/:id/trial` | | `{trial, able}`: the copy on which a waiting change can be used, if one runs, and whether the product can be tried this way |
| POST, DELETE `/api/projects/:id/trial` | | start the waiting version on a copy of the data, or throw both away |
| POST `/api/rules` · DELETE `/api/rules/:id` | `{text}` | the owner's standards, which the reader enforces |
| POST `/api/projects` | `{idea, name?, autonomy, research}` | `Project`; discovery starts at once |
| POST `/api/projects` | `{path, autonomy}` | adds an existing repository |
| GET `/api/projects/:id` | | `ProjectView` |
| PATCH `/api/projects/:id` | `{name?, paused?, archived?, settings?}` | `Project` |
| GET `/api/projects/:id/events?limit=` | | `FactoryEvent[]`, oldest first |
| POST `/api/projects/:id/answers` | `{answers: {[questionId]: string}}` | missing answers use the recommendation |
| POST `/api/projects/:id/approve` | `{what: 'blueprint' \| 'design' \| 'release', approved, note?}` | not approved + note = revise with that note |
| POST `/api/projects/:id/changes` | `{request}` | starts a change to the product; several can be under way at once |
| GET `/api/projects/:id/changes/:node` | | `ChangeReport`: before and after, risk by harm, reading order, decisions, what was caught |
| GET `/api/projects/:id/changes/:node/page` | | the same as one HTML page that can be saved and sent to somebody |
| POST `/api/projects/:id/changes/:node/talk` | `{text}` | asks about a change: `{run}`; the answer comes as an event |
| POST `/api/projects/:id/changes/:node/prove` | | asks for requirements that make the lines run which no check has run yet |
| GET, PUT `/api/projects/:id/orders` | `{id?, words, when: 'day' \| 'week' \| 'month' \| 'release', act?, on?}` | `Order[]`: what somebody looks after from now on; `act` lets the first proposal begin by itself. At most twelve |
| POST `/api/projects/:id/orders/:id/look` | | looks now: `{run}` |
| DELETE `/api/projects/:id/orders/:id` | | takes the order out |
| GET, PUT `/api/projects/:id/linear` | `{label?, answer?}` or `{off: true}` | issues in Linear with that label become work. A label belongs to one product |
| GET, PUT `/api/projects/:id/github` | `{label?, issues?, open?, answer?, merge?}` or `{off: true}` | what Ptah may do on GitHub by itself: take issues with that label as work, open pull requests, answer reviews, merge |
| GET `/api/projects/:id/flow` | | `Flow`: who works on what, a line for each piece of work, with the people named on commits and issues, and what waits for the owner |
| POST `/api/projects/:id/trace` | | follows every promise through the code once more |
| GET `/api/projects/:id/anatomy` | | `Anatomy`: the parts of the product, who uses whom, and the way of each promise; `guide` explains it in a few parts with real actions followed through them, once an agent has written it and it was held against what ran |
| GET `/api/projects/:id/history` | | `VersionPast[]`: what became of every version, newest first |
| GET, PUT `/api/projects/:id/nearby` | `{on}` | whether devices on the same network can reach the product |
| GET, POST `/api/projects/:id/changes/:node/pull-request` | | its state and checks; POST pushes the branch and opens it |
| POST `/api/projects/:id/sync` | | takes in new commits from the owner's repository |
| POST `/api/projects/:id/open-editor` | | opens the code in the owner's editor |
| POST `/api/projects/:id/sessions/:session/message` | `{text}` | writes to a working agent |
| POST `/api/projects/:id/strength` | | plants faults to test the checks |
| POST `/api/projects/:id/try` | `{args, input}` | runs a released command-line product once in the sandbox: `{code, output, ms}` |
| POST `/api/projects/:id/request` | `{method, path, body, authorization}` | sends one request to the released service: `{status, type, body, ms}` |
| GET `/api/projects/:id/view` | | `{url}` of a second door to the released product that lets the owner point at an element; only the control centre may frame it |
| POST `/api/projects/:id/deploy` | `{host, port}` | puts the released version on the owner's own server over ssh |
| PUT `/api/projects/:id/hosts` | `{hosts}` | hosts that releases may reach |
| PUT `/api/projects/:id/secrets` | `{name, value}` | an empty value removes it; returns names only |
| GET `/api/projects/:id/problems` | | what the newest build, tests and checks found, with places in the code |
| GET `/api/projects/:id/search?q=` | | `{total, found: {file, line, text}[]}` |
| POST `/api/projects/:id/changes/:node/take-back` | | takes a finished change back: its commits are undone in new ones, the requirements it added are withdrawn and those it reworded say again what they said before |
| POST `/api/projects/:id/commits/:sha/undo` | `{file?, hunk?}` | takes back a commit, a file of it or one part |
| POST `/api/projects/:id/verify` | | re-runs every check on the current commit |
| POST `/api/projects/:id/release` | | runs the gates and releases |
| POST `/api/projects/:id/releases/:node/rollback` | | makes a previous release live |
| POST `/api/projects/:id/stop` | | stops the live product |
| GET `/api/projects/:id/logs` | | `{text}` from the live product |
| GET `/api/projects/:id/claims/:claim` | | `ClaimTrace` |
| GET `/api/projects/:id/artifacts/:name` | | a screenshot or other evidence file |
| GET `/api/projects/:id/sessions/:session` | | `{lines: {ts, text}[]}` agent activity |
| POST `/api/runs/:run/cancel` · `/retry` | retry: `{guidance?}` | |
| GET `/api/projects/:id/tree` | | `string[]` of repository paths |
| GET `/api/projects/:id/file?path=` | | `{content, binary}` |
| PUT `/api/projects/:id/file` | `{path, content, message?}` | `{commit, expired: string[]}` claims whose proof expired |
| GET `/api/projects/:id/commits` | | `Commit[]` |
| GET `/api/projects/:id/commits/:sha` | | `{diff}` |
| GET `/api/projects/:id/design` | | `DesignView` |
| POST `/api/projects/:id/design/edit` | `{edits: DesignEdit[], tokens?: {[name]: value}}` | new `DesignView` |
| POST `/api/projects/:id/design/ask` | `{request, fid?}` | starts a run; a `design.*` event announces the new version |
| POST `/api/projects/:id/design/try` | | people played by agents try the prototype: `{run}` |
| POST `/api/projects/:id/design/restore` | `{version}` | new `DesignView` |
| POST `/api/projects/:id/lessons/:node/promote` | | shares a lesson with future projects |
| POST `/api/projects/:id/terminals` | `{cols, rows}` | `{id, url}`: a shell in the project's sandbox, and where its `$PORT` answers |
| GET `/api/terminals/:id/output` | | raw bytes, held open |
| POST `/api/terminals/:id/input` | `{data}` | |
| POST `/api/terminals/:id/resize` | `{cols, rows}` | |
| DELETE `/api/terminals/:id` | | |

Prototype HTML: every meaningful element carries a unique `data-fid`. Tokens are CSS custom properties in the
`:root` block of `<style id="tokens">`. Frame `DesignView.url` (or a version's `url`) in
`<iframe sandbox="allow-scripts allow-forms">`: the server sends it with its own content policy and an opaque origin, and
inlines `ui/dist/inspector.js`. `srcdoc` does not work, because it inherits this page's policy and blocks inline scripts.
Capacity values are fractions from 0 to 1.
