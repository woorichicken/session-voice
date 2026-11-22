# session-voice

A secretary attached to **one** CLI Manager terminal session. You talk; it turns that into a clear
instruction for the agent in the session (Claude Code, Codex, OpenClaw, Hermes CLI — anything in a
terminal), watches the session, and reports back in 1–3 sentences.

Voice comes later on top of the same `Secretary` class. Today it runs in text mode.

## Run

```bash
pnpm install
# CLI Manager › Settings › Control API must be on (it writes ~/.climanager/control-api.json)
export OPENAI_API_KEY=...        # never commit it
export SV_MODEL=<chat model>     # no default on purpose — names change
# optional: SV_OPENAI_BASE_URL=<any OpenAI-compatible server> (OpenRouter, Ollama, LM Studio …)

node src/cli.ts sessions              # find the session
node src/cli.ts attach <id or 8 chars>
node src/cli.ts report <id> [waitSec]
```

## Layout

| File | Role |
|---|---|
| `src/clim.ts` | Control API client: `tail`, `wait`, `sendText`, `sendKeys` |
| `src/digest.ts` | Per-session cache: read position, rolling summary, open question — [decision 0001](docs/decisions/0001-session-cache.md) |
| `src/mask.ts` | Hides keys, tokens, home path before anything goes to a model |
| `src/secretary.ts` | Rules, three tools (`send_to_session` · `read_session` · `answer_question`), the tool loop, `report` |
| `src/provider.ts` + `src/providers/` | Model interface; `openai.ts` (default, Chat Completions), `fake.ts` (tests) |

## Checks

```bash
pnpm typecheck
pnpm test                 # unit, no network
pnpm live-check           # real CLI Manager, own ephemeral session running CLImanger's agent-mock; no model key
```

`live-check` opens one session of its own and closes it; it never touches the user's sessions.

## Not done yet

See [docs/backlog.md](docs/backlog.md).
