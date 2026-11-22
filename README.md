# session-voice

**A voice secretary in front of one terminal session.** You say what you want; it turns that into a clear
instruction for the coding agent in the session (Claude Code, Codex, or anything that runs in a terminal),
waits while the agent works, and tells you, by voice, when it is done or when the agent is asking something.

[![Demo: one spoken request, the session works, a spoken report comes back](docs/demo-poster.png)](docs/demo.mp4)

▶ [Watch the 85-second demo with sound](docs/demo.mp4) ([vertical version](docs/demo-vertical.mp4)). The same
secretary works with three sessions: Claude Code creates a file, Codex fixes a bug, and a plain terminal runs
the tests. Everything is real: OpenAI realtime voice, [CLI Manager](https://github.com/agi040922/CLI_manager),
and the agents. Two things are stand-ins: the user's voice is macOS text-to-speech played into a fake
microphone, and the background music was added afterwards. Stretches where a session is working run at 4x speed.

> 한국어 요약: 세션마다 붙는 음성 비서입니다. 말로 일을 맡기면 비서가 지시를 정리해 세션에 넣습니다.
> 세션이 일하는 동안 기다리고, 끝나거나 질문이 뜨면 음성으로 보고합니다.

## How it works

```
mic/speaker ⇄ WebRTC ⇄ OpenAI Realtime          (audio goes browser ⇄ OpenAI directly)
browser ── tool calls ──▶ local server ──▶ Secretary ──▶ CLI Manager Control API ──▶ the session
local server ── "report" (SSE) ──▶ browser ──▶ the voice says it
```

- **Three tools**: `send_to_session`, `read_session`, `answer_question` (allow-listed keys only, and only
  after you chose). The secretary never answers a question in the session on its own.
- **Reports**: after an instruction goes out, the server waits until the session is idle or asks
  something. It then summarizes only the lines that are new since the last read, using a cheap text
  model, and pushes 1–3 sentences to the voice.
- **Session memory** lives in `~/.session-voice/sessions/<id>.json`: where reading stopped, a rolling
  summary, and the open question. See [decision 0001](docs/decisions/0001-session-cache.md).
- **Secrets are masked** before anything goes to a model: keys, tokens, `Bearer …`, `NAME=value`, and
  the home folder. See [decision 0002](docs/decisions/0002-what-goes-to-the-cloud.md).
- **Models are pluggable**: the text side speaks OpenAI Chat Completions, so any OpenAI-compatible
  server works through `SV_OPENAI_BASE_URL`. The voice side is OpenAI Realtime for now.

## Run

Requirements: macOS or Linux, Node ≥ 22.18, [CLI Manager](https://github.com/agi040922/CLI_manager) with
**Settings › Control API** turned on, and an OpenAI API key.

```bash
pnpm install
mkdir -p ~/.session-voice && chmod 700 ~/.session-voice
cat > ~/.session-voice/.env <<'EOF'
OPENAI_API_KEY=sk-...
SV_MODEL=gpt-5.4-mini
SV_REALTIME_MODEL=gpt-realtime-2.1
SV_VOICE=marin
SV_TRANSCRIBE_MODEL=gpt-4o-mini-transcribe
EOF
chmod 600 ~/.session-voice/.env

pnpm voice            # → http://127.0.0.1:47900 — pick a session, press Start, talk
```

Model names are not built into the code. Use the ones your account lists (`GET /v1/models`).

Text mode without voice:

```bash
node src/cli.ts sessions
node src/cli.ts attach <session id or its first 8 chars>
node src/cli.ts report <id> [waitSeconds]
```

## Checks

```bash
pnpm typecheck && pnpm test         # unit, no network
pnpm live-check                     # real CLI Manager, its own ephemeral session, scripted model (no key)
node scripts/model-check.ts         # one real text-model round (needs a key)
node scripts/replay-check.ts        # replays a real Claude Code recording, counts lost read positions
```

The live checks open their own ephemeral session and close it afterwards. They never read or type into
your sessions.

## Layout

| File | Role |
|---|---|
| `src/voice/server.ts` · `page.html` | Voice front: client secret, tool endpoint, report stream, session screen |
| `src/secretary.ts` | Rules, the three tools, tool loop (capped), `report` |
| `src/digest.ts` | Per-session memory and "what is new" by content |
| `src/clim.ts` | CLI Manager Control API client |
| `src/mask.ts` | Secret masking |
| `src/providers/` | `openai.ts` (Chat Completions, also OpenAI-compatible servers), `fake.ts` (tests) |

## Status

v0.1, early. Open work is in [docs/backlog.md](docs/backlog.md): a secretary over all sessions, reading the
agent's transcript instead of the screen, and keys that are split across wrapped lines.

## License

MIT
