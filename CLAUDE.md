# CLAUDE.md

Session secretary for CLI Manager. Start with [README.md](README.md).

| When | Read |
|---|---|
| Changing what is remembered per session, or what is sent to a model | [docs/decisions/0001-session-cache.md](docs/decisions/0001-session-cache.md) |
| Changing what is sent to OpenAI (voice, screen lines, keys) | [docs/decisions/0002-what-goes-to-the-cloud.md](docs/decisions/0002-what-goes-to-the-cloud.md) |
| Picking up deferred work, or parking something | [docs/backlog.md](docs/backlog.md) |
| Calling the Control API | CLImanger `docs/architecture/control-api.md` |

Invariants:
- Everything that goes to a model passes `maskSecrets`/`maskLines` first. `test/secretary.test.ts` holds it.
- The secretary never answers a question in the session by itself; `answer_question` only takes allow-listed keys.
- Tool rounds are capped (`MAX_TOOL_ROUNDS`); the last round has no tools.
- Tests and the live check never read or type into the user's sessions. Code is TypeScript run by Node's
  type stripping — no parameter properties, no enums (`erasableSyntaxOnly`).
- `pnpm typecheck && pnpm test` before a commit; `pnpm live-check` when `clim.ts`, `digest.ts` or `secretary.ts` changes.
