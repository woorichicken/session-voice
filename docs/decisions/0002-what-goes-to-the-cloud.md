# 0002 — What leaves this machine, and to whom

Date: 2026-11-22 · Status: accepted (the user chose OpenAI realtime voice as the default)

## What is sent

| Data | Goes to | When |
|---|---|---|
| Your voice | OpenAI Realtime (browser ⇄ OpenAI over WebRTC; this server never sees audio) | while a call is on |
| Masked screen lines from the session (new lines only, ≤60 per read for the voice model) | OpenAI Realtime (`read_session` result) and the text model (`report`) | on a read or a report |
| Masked instruction you gave, rolling summary | same | each turn |
| The API key | OpenAI only, from the local server | to mint a 10-minute client secret |

The browser gets only the short-lived client secret, never the API key. The server listens on
127.0.0.1 and refuses other origins.

## What is not sent

- Unmasked secrets. `maskLines` runs before every model call (`test/secretary.test.ts` holds it).
  **Known gap:** a key split across two wrapped terminal rows leaves its second half unmasked
  (backlog, fix before wide use).
- Your home path and account name (shown as `~` and `<user>`).
- Anything from sessions other than the one the secretary is attached to.

## Why this is acceptable

The session already runs a cloud coding agent that reads the same files; the secretary sends a masked
subset of what that agent already printed. The demo recording is made with a stand-in voice.

## Not covered

CLI Manager's own dictation log (its decision 0012) stays on the Mac and is not read by this project.
