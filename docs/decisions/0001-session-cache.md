# 0001 — Session memory lives in a local file, and only new lines go to the model

Date: 2026-11-22 · Status: accepted

## Problem

"Session caching" means two things here:

1. **Cost** — re-sending the whole screen every turn grows the bill with the session's length.
2. **Continuity** — a model or voice conversation ends or resets; what the secretary knows about the
   session must not end with it.

## Decision

- One file per session, `~/.session-voice/sessions/<id>.json` (folder 0700, file 0600):
  `anchor` (where we stopped reading), `summary` (rolling, ≤1200 chars), `openQuestion`, `lastTask`.
  Everything in it is already masked.
- A model request carries: fixed rules + tools (never change, first) → the digest → **only the lines
  new since the anchor**. The fixed part first lets providers with prefix caching reuse it; for OpenAI
  the request also carries `prompt_cache_key = session-voice:<id>`. OpenAI's minimum cacheable prefix
  is 1,024 tokens on GPT-5.6+ (developers.openai.com, prompt-caching guide, read 2026-11-22) — our fixed
  part is shorter, so the real saving today comes from sending only new lines, not from the provider cache.
- The Control API has no read cursor and agent TUIs redraw, so the anchor is **content**, not a line
  number: the last 16 content lines (input box, footer and spinner lines excluded). On the next read the
  longest matching run of those lines is searched for; trailing ones may be skipped (a moved prompt, an
  answered question dialog). Not found → the whole tail that was read (120 lines, `DEFAULT_TAIL_LINES`), flagged `lostPosition`.
- Limit: each read sees only the last 120 lines. If more than that scroll by between two reads, the
  middle is never seen — a long unattended job is summarized from its end. Reads during `wait` do not
  help (it returns the tail too). Raising the tail raises cost; the transcript route (backlog) removes it.

## Why not

- **Line numbers / byte offsets** — the screen is redrawn; numbers move. (Found live: an answered
  question dialog vanished and an 8-line anchor that ended in it was lost.)
- **Keep everything in the model conversation** — dies with the conversation and grows without limit.
- **Read the agent's transcript file instead of the screen** — cleaner input, but the Control API has no
  route for it today; reading `~/.claude/projects` directly would tie us to one agent. Backlog.

## Revisit when

- The Control API gains a transcript route or a read cursor.
- A session's fixed prompt passes ~1,024 tokens (then check `cached_tokens` in usage).
