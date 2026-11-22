// Voice front for the session secretary.
//
//   browser (mic/speaker) ⇄ WebRTC ⇄ OpenAI Realtime          (audio never passes through this server)
//   browser ──tool calls──▶ this server ──▶ Secretary ──▶ CLI Manager Control API
//   this server ──SSE "report"──▶ browser ──▶ Realtime speaks it
//
// The real API key stays here; the browser only gets a short-lived client secret.
// Listens on 127.0.0.1 only. Contract checked against developers.openai.com (realtime client_secrets,
// /v1/realtime/calls, function_call_output) on 2026-11-22.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ClimClient } from '../clim.ts'
import { loadEnv } from '../env.ts'
import { maskLines } from '../mask.ts'
import { openAIFromEnv } from '../providers/openai.ts'
import { Secretary, SYSTEM_PROMPT, TOOLS } from '../secretary.ts'

loadEnv()

const PORT = Number(process.env.SV_PORT ?? 47900)
const HOST = '127.0.0.1'
const CLIENT_SECRET_TTL_SECONDS = 600
const SETTLE_MAX_MS = 30 * 60_000
const SCREEN_LINES = 40
const HERE = dirname(fileURLToPath(import.meta.url))

const REALTIME_MODEL = required('SV_REALTIME_MODEL')
const VOICE = process.env.SV_VOICE ?? 'marin'
const TRANSCRIBE_MODEL = process.env.SV_TRANSCRIBE_MODEL // optional: captions of what I said
const API_KEY = required('OPENAI_API_KEY')

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set (put it in ~/.session-voice/.env)`)
  return value
}

const VOICE_RULES = `
Voice rules:
- Speak Korean, short and natural, like a phone call with a colleague.
- After you send work, say it went out and that you will report when it is done. Do not wait on the line.
- A user message that starts with "[SESSION REPORT]" comes from the watcher, not from the user: tell the user that report in 1–2 sentences, in your own words.`

const api = new ClimClient()
const textModel = openAIFromEnv()
const secretaries = new Map<string, Secretary>()
const watching = new Set<string>()
const listeners = new Map<string, Set<ServerResponse>>()

function secretaryFor(sessionId: string) {
  let s = secretaries.get(sessionId)
  if (!s) {
    s = new Secretary(sessionId, api, textModel)
    secretaries.set(sessionId, s)
  }
  return s
}

function emit(sessionId: string, event: Record<string, unknown>) {
  for (const res of listeners.get(sessionId) ?? []) res.write(`data: ${JSON.stringify(event)}\n\n`)
}

/** After an instruction went out: wait until the session settles, then push one spoken report. */
function watch(sessionId: string) {
  if (watching.has(sessionId)) return
  watching.add(sessionId)
  const secretary = secretaryFor(sessionId)
  emit(sessionId, { type: 'watching' })
  secretary
    .waitUntilSettled(SETTLE_MAX_MS, 30_000)
    .then(() => secretary.report(0))
    .then((r) => emit(sessionId, { type: 'report', spoken: r.spoken, state: r.state, awaitingInput: r.awaitingInput }))
    .catch((e) => emit(sessionId, { type: 'report-failed', message: String(e?.message ?? e) }))
    .finally(() => watching.delete(sessionId))
}

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const raw = Buffer.concat(chunks)
  if (req.headers['content-type']?.startsWith('application/json')) return JSON.parse(raw.toString('utf8') || '{}')
  return raw
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

async function mintClientSecret(sessionId: string) {
  const secretary = secretaryFor(sessionId)
  const digest = secretary.digest
  const instructions = [
    SYSTEM_PROMPT,
    VOICE_RULES,
    `\nSession: ${sessionId}\nLast instruction sent: ${digest.lastTask ?? '(none)'}\nSummary so far: ${digest.summary || '(nothing yet)'}`,
  ].join('\n')
  const session: Record<string, unknown> = {
    type: 'realtime',
    model: REALTIME_MODEL,
    instructions,
    tools: TOOLS.map((t) => ({ type: 'function', ...t })),
    tool_choice: 'auto',
    audio: {
      output: { voice: VOICE },
      input: {
        turn_detection: { type: 'server_vad' },
        ...(TRANSCRIBE_MODEL ? { transcription: { model: TRANSCRIBE_MODEL } } : {}),
      },
    },
  }
  const r = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expires_after: { anchor: 'created_at', seconds: CLIENT_SECRET_TTL_SECONDS }, session }),
  })
  const data = await r.json()
  if (!r.ok) throw new Error(`client secret failed: ${r.status} ${data?.error?.message ?? ''}`)
  return { value: data.value as string, model: REALTIME_MODEL }
}

const server = createServer(async (req, res) => {
  try {
    // Same-origin only: a web page elsewhere must not be able to drive a terminal through us.
    const origin = req.headers.origin
    if (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`) return json(res, 403, { error: 'origin' })
    const url = new URL(req.url ?? '/', `http://${HOST}`)
    const sessionId = url.searchParams.get('session') ?? ''

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(readFileSync(join(HERE, 'page.html')))
    }
    if (req.method === 'GET' && url.pathname === '/api/sessions') {
      const sessions = await api.listSessions(url.searchParams.get('query') ?? undefined)
      return json(res, 200, sessions.filter((s) => s.state !== 'exited').map((s) => ({ id: s.id, name: s.name, workspaceName: s.workspaceName, state: s.state })))
    }
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return json(res, 400, { error: 'session' })

    if (req.method === 'POST' && url.pathname === '/api/connect') {
      return json(res, 200, await mintClientSecret(sessionId))
    }
    if (req.method === 'POST' && url.pathname === '/api/tool') {
      const { name, arguments: args, callId } = await body(req)
      const output = await secretaryFor(sessionId).runTool({ id: String(callId ?? ''), name: String(name), arguments: String(args ?? '{}') })
      if (name === 'send_to_session' && JSON.parse(output).ok) watch(sessionId)
      return json(res, 200, { output })
    }
    if (req.method === 'GET' && url.pathname === '/api/screen') {
      const out = await api.tail(sessionId, SCREEN_LINES)
      return json(res, 200, { lines: maskLines(out.lines), state: out.session.state, awaitingInput: out.session.awaitingInput, name: out.session.name })
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
      res.write(': connected\n\n')
      if (!listeners.has(sessionId)) listeners.set(sessionId, new Set())
      listeners.get(sessionId)!.add(res)
      req.on('close', () => listeners.get(sessionId)?.delete(res))
      return
    }
    // Demo recording only: the page uploads what was heard so the video can carry sound.
    if (req.method === 'POST' && url.pathname === '/api/demo-audio' && process.env.SV_DEMO_DIR) {
      mkdirSync(process.env.SV_DEMO_DIR, { recursive: true })
      writeFileSync(join(process.env.SV_DEMO_DIR, 'conversation.webm'), await body(req))
      writeFileSync(join(process.env.SV_DEMO_DIR, 'audio-start.txt'), url.searchParams.get('start') ?? '')
      return json(res, 200, { ok: true })
    }
    json(res, 404, { error: 'not_found' })
  } catch (error: any) {
    json(res, 500, { error: String(error?.message ?? error) })
  }
})

server.listen(PORT, HOST, () => console.log(`session-voice: http://${HOST}:${PORT}`))
