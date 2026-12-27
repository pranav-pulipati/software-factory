# Working on Factory

- Read `docs/ARCHITECTURE.md` and `docs/STANDARDS.md` first. Update `docs/STATUS.md` when what is proven changes; never mark something verified without naming the execution.
- Server code is TypeScript that Node runs directly: erasable syntax only, `.ts` import extensions, no third-party imports in `src/`.
- `test/architecture.test.ts` enforces module direction. Agents never approve, merge, release or set proof.
- Any code path that touches a builder's files on the host must assume they are hostile: use `confine()` and `Repo`, never plain `git` or unresolved paths.
- `npm run check` before committing. Pipeline and browser tests take about a minute each and start `factory-app-*` systemd user units, which they stop.
- Interface work: `ui/DESIGN.md` holds the direction.
