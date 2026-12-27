# Extending the workforce

Agents can use your own tools and follow your own guides. Both live in the data directory
(`~/.local/share/software-factory`) and apply without a restart. `factory extensions` tries each one.

## Tools: MCP servers

`extensions.json`:

```json
{
  "servers": {
    "tracker": {
      "command": ["node", "/home/me/tools/tracker-mcp.js"],
      "env": { "TRACKER_TOKEN": "${TRACKER_TOKEN}" },
      "roles": ["architect", "builder"],
      "tools": ["search_issues", "get_issue"]
    },
    "docs": { "url": "https://docs.example.com/mcp", "headers": { "Authorization": "Bearer ${DOCS_TOKEN}" } }
  }
}
```

- `command` runs on your machine as you. `url` must be https, or a server on this machine.
- `${NAME}` is filled from the environment of `factory serve`, so tokens stay out of the file.
- `tools` lists what is lent out. Name only the tools you need: a tool that can write or send does so
  without asking you, and an agent that reads hostile text can be talked into calling it.
- `roles` defaults to researcher, architect, designer and builder. The roles that judge the work
  (`qa`, `referee`, `security`, `design-review`) get a server only when you name them. A tool shared by
  a builder and the author of its checks could carry hints between them.
- `projects` limits a server to some project ids.

A server that is down is left out and noted in the session log; work continues.

## Guides

A guide is `guides/<name>/SKILL.md`, in the format other tools use:

```markdown
---
description: How we write database migrations. Read before changing a schema.
roles: architect, builder
---
Every migration is reversible...
```

Agents see the names and descriptions, and read a guide in full when it applies.

## In a repository

A builder reads `AGENTS.md`, `CLAUDE.md` and `CONTRIBUTING.md` when they exist and follows their conventions.
They cannot change the task, the contract or who approves.

## Models

`config.json` adds any OpenAI-compatible provider; the `models` setting routes a role to it.
