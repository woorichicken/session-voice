# Backlog

## Open

- **Voice on top of `Secretary`** — default: OpenAI realtime voice; tools stay the same three. Before it
  ships: a decision record on sending audio and screen text to a cloud (CLImanger decision 0012 keeps its
  own dictation log local; this repo needs its own rule). Model name and price: check the official docs
  at build time, not memory.
- **A secretary over all sessions** (user decision 2026-11-22: after the per-session one). Knows each
  session's digest only; hands work to a session secretary.
- **Transcript instead of screen** — cleaner summaries; needs a Control API route (none today, see
  decision 0001). Trigger: the screen anchor reports `lostPosition` often in real use.
- **First real model run** — `openai.ts` is written against the API reference but has not called the API
  yet (no key on this machine for this project). Run `report` on a scratch session and note `usage`.
- **Interrupt rule** — when another session asks a question while you are talking to this one: queue or
  speak now. Needs the all-sessions secretary first.
- **Non-terminal agents** (an agent reachable only by a chat bot): a second `SessionApi` implementation.
