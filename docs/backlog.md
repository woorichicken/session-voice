# Backlog

## Open

- **Spoken names get misheard** (demo 2026-11-22): "app 점 js" was heard as "etf.js" and Codex searched for a
  file that does not exist; "덧셈" became "더 센". The secretary should check a spoken file name against the
  session's files (read_session, or a cheap `ls` through the agent) and repeat it back only when it matches
  nothing. Transcription `prompt` with the session's file names is another lever.
- **A rule example became the action**: the shell rule's example `"npm test"` was sent to a Codex session on an
  unclear request. Examples were removed and "ask before sending when unsure" added; keep prompt examples out of
  action rules.

- **Voice follow-ups** (voice landed 2026-11-22, `src/voice/`): measure cost per call (realtime audio
  minutes + report tokens); the screen panel wraps Claude Code's box tables (try `white-space: pre` with
  horizontal clip); a demo take where the session asks and the user answers by voice (the answer has to be
  spoken after the question — needs a scripted mic, not a fixed WAV).
- **A secretary over all sessions** (user decision 2026-11-22: after the per-session one). Knows each
  session's digest only; hands work to a session secretary.
- **Transcript instead of screen** — cleaner summaries; needs a Control API route (none today, see
  decision 0001). Trigger: the screen anchor reports `lostPosition` often in real use.
- **Fix before the first real model call — wrapped keys:** the terminal folds long lines (seen live: a
  command line broke in two). A key split across two rows has its second half left unmasked: the
  patterns need the whole token. Join soft-wrapped rows before masking (CLImanger's `maskSecrets`
  handles a key cut at the right edge — port that).
- **History trimming can drop the user's own message** when a turn uses all tool rounds (6 calls + 6
  results > `HISTORY_MAX` 12). Trim by turns, not messages.
- **Provider cache placement:** the digest (summary) sits before the conversation, so every summary
  change invalidates the cached prefix after the rules. Move the digest after the history when the
  fixed part grows past the provider minimum.
- **Interrupt rule** — when another session asks a question while you are talking to this one: queue or
  speak now. Needs the all-sessions secretary first.
- **Non-terminal agents** (an agent reachable only by a chat bot): a second `SessionApi` implementation.
