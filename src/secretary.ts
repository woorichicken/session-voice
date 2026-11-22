// A secretary bound to ONE session. It turns what I say into a clear instruction for that session,
// reads the session back, and reports to me in a few sentences.
//
// Prompt layout is deliberate (cache-friendly): the fixed part — rules and tools — comes first and
// never changes; the session digest and new lines come after it. Providers that cache a stable
// prefix (OpenAI does) then reuse the fixed part across every turn.

import { ClimError, type SessionApi } from './clim.ts'
import { DigestStore, makeAnchor, newLinesSince, type Digest } from './digest.ts'
import { maskLines, maskSecrets } from './mask.ts'
import type { Message, ModelProvider, ToolCall, ToolSpec } from './provider.ts'

const MAX_TOOL_ROUNDS = 6 // some models never stop retrying a failing tool; force a text answer after this
const HISTORY_MAX = 12 // messages of my conversation with the secretary kept in memory
const SUMMARY_MAX_CHARS = 1200
const MAX_WAIT_SECONDS = 600
const READ_TOOL_MAX_LINES = 60
const ALLOWED_KEYS = new Set(['enter', 'escape', 'tab', 'up', 'down', 'left', 'right', 'space', 'backspace', 'ctrl-c', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'y', 'n'])

export const SYSTEM_PROMPT = `You are a voice secretary attached to ONE terminal session where a coding agent works.
You talk with the user (Korean) and with the session through tools. You are not the engineer: the agent in the session does the technical work.

Rules:
- Before the first instruction you send in a conversation, call read_session once to see what is running in the session.
- If the session shows a plain shell prompt with no agent running, send one shell command, not a sentence. Never invent a command or a file name the user did not ask for.
- If you are not sure what the user asked (a word sounded unclear), ask them before sending anything.
- When the user gives work, turn it into one clear instruction (goal, what "done" means, what not to do) and send it with send_to_session. Keep the user's own words for names and paths.
- Ask the user only when (1) the goal or the done-criterion is unclear before sending, (2) the session asks a question, (3) the work seems stuck. Otherwise act.
- Never answer a question shown in the session on your own. Tell the user what it asks and the choices; use answer_question only after the user chose.
- If send_to_session reports awaiting_input, the session is asking something — read it and tell the user.
- Reports to the user are 1–3 short spoken sentences: state (working / question / done / stuck), the one thing that matters, and what the user may want to decide. Do not read out file paths or code.
- Masked values ("[masked]") are secrets; never ask for them.`

export const TOOLS: ToolSpec[] = [
  {
    name: 'send_to_session',
    description: 'Type an instruction into the session and press Enter.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'read_session',
    description: 'Read what is new in the session since the last read, plus its state. Optionally wait until it goes quiet first.',
    parameters: {
      type: 'object',
      properties: { wait_seconds: { type: 'number', description: '0 = read now; up to 600 = wait until the session is idle or asks something' } },
    },
  },
  {
    name: 'answer_question',
    description: 'Press keys to answer a question shown in the session, after the user decided. Keys: a digit, y/n, enter, escape, up/down, tab.',
    parameters: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } } }, required: ['keys'] },
  },
]

export interface Report {
  spoken: string
  summary: string
  state: string
  awaitingInput: boolean
}

export class Secretary {
  readonly sessionId: string
  private api: SessionApi
  private model: ModelProvider
  private store: DigestStore
  private history: Message[] = []

  constructor(sessionId: string, api: SessionApi, model: ModelProvider, store = new DigestStore()) {
    this.sessionId = sessionId
    this.api = api
    this.model = model
    this.store = store
  }

  get digest(): Digest {
    return this.store.load(this.sessionId)
  }

  private contextMessage(digest: Digest): Message {
    const parts = [
      `Session id: ${this.sessionId}`,
      `Last instruction sent: ${digest.lastTask ?? '(none)'}`,
      `Open question in the session: ${digest.openQuestion ?? '(none)'}`,
      `Summary so far: ${digest.summary || '(nothing yet)'}`,
    ]
    return { role: 'system', content: parts.join('\n') }
  }

  /** New lines since the last read; moves the read position. Everything returned is masked. */
  async readNew(waitSeconds = 0) {
    const wait = Math.max(0, Math.min(MAX_WAIT_SECONDS, Number(waitSeconds) || 0))
    const out = wait > 0 ? await this.api.wait(this.sessionId, wait * 1000) : await this.api.tail(this.sessionId)
    const lines = maskLines(out.lines)
    const digest = this.store.load(this.sessionId)
    const fresh = newLinesSince(digest.anchor, lines)
    digest.anchor = makeAnchor(lines)
    digest.openQuestion = out.session.awaitingInput ? fresh.lines.slice(-15).join('\n') || lines.slice(-15).join('\n') : null
    this.store.save(digest)
    return {
      state: out.session.state,
      awaitingInput: out.session.awaitingInput,
      timedOut: 'timedOut' in out ? (out as { timedOut: boolean }).timedOut : false,
      lostPosition: fresh.lostPosition,
      newLines: fresh.lines,
    }
  }

  /** Run one tool call. Public: the voice server runs the tools the realtime model asks for. */
  async runTool(call: ToolCall): Promise<string> {
    let args: Record<string, unknown>
    try {
      args = JSON.parse(call.arguments || '{}')
    } catch {
      return JSON.stringify({ error: 'bad_arguments' })
    }
    try {
      if (call.name === 'send_to_session') {
        const text = String(args.text ?? '').trim()
        if (!text) return JSON.stringify({ error: 'empty_text' })
        await this.api.sendText(this.sessionId, text)
        const digest = this.store.load(this.sessionId)
        digest.lastTask = maskSecrets(text).slice(0, 500)
        this.store.save(digest)
        return JSON.stringify({ ok: true })
      }
      if (call.name === 'read_session') {
        const r = await this.readNew(Number(args.wait_seconds ?? 0))
        // Only the end goes back to the model: a long screen would flood a voice turn.
        return JSON.stringify({ ...r, newLines: r.newLines.slice(-READ_TOOL_MAX_LINES).join('\n'), omittedLines: Math.max(0, r.newLines.length - READ_TOOL_MAX_LINES) })
      }
      if (call.name === 'answer_question') {
        const keys = Array.isArray(args.keys) ? args.keys.map(String) : []
        const bad = keys.filter((k) => !ALLOWED_KEYS.has(k))
        if (keys.length === 0 || bad.length) return JSON.stringify({ error: 'keys_not_allowed', bad })
        await this.api.sendKeys(this.sessionId, keys)
        return JSON.stringify({ ok: true })
      }
      return JSON.stringify({ error: 'unknown_tool' })
    } catch (error) {
      if (error instanceof ClimError) {
        // Status codes carry meaning in the Control API; pass the code to the model, not a stack.
        return JSON.stringify({ error: error.code, status: error.status })
      }
      throw error
    }
  }

  private remember(message: Message) {
    this.history.push(message)
    // Trim from the front, but never leave a tool answer without the call that asked for it.
    while (this.history.length > HISTORY_MAX || this.history[0]?.role === 'tool') this.history.shift()
  }

  /** One turn: what I said → (tools) → what the secretary says back. */
  async handle(userText: string): Promise<string> {
    this.remember({ role: 'user', content: maskSecrets(userText) })
    for (let round = 0; ; round++) {
      const forceText = round >= MAX_TOOL_ROUNDS
      const messages: Message[] = [
        { role: 'system', content: SYSTEM_PROMPT + (forceText ? '\nStop calling tools now and answer the user with what you know.' : '') },
        this.contextMessage(this.store.load(this.sessionId)),
        ...this.history,
      ]
      const result = await this.model.complete({ messages, tools: forceText ? [] : TOOLS, cacheKey: `session-voice:${this.sessionId}` })
      if (forceText || result.toolCalls.length === 0) {
        const text = result.text?.trim() || '(no answer)'
        this.remember({ role: 'assistant', content: text })
        return text
      }
      this.remember({ role: 'assistant', content: result.text, toolCalls: result.toolCalls })
      for (const call of result.toolCalls) {
        this.history.push({ role: 'tool', toolCallId: call.id, content: await this.runTool(call) })
      }
    }
  }

  /**
   * Wait (without moving the read position) until the session is idle, asks something, or exits.
   * `wait` timing out is "still running", not a failure. Returns false if maxMs ran out first.
   */
  async waitUntilSettled(maxMs: number, sliceMs = 60_000): Promise<boolean> {
    const deadline = Date.now() + maxMs
    while (Date.now() < deadline) {
      const out = await this.api.wait(this.sessionId, Math.min(sliceMs, deadline - Date.now()))
      if (out.session.awaitingInput || out.session.state === 'exited' || !out.timedOut) return true
    }
    return false
  }

  /** Read what is new and turn it into a short spoken report + an updated rolling summary. */
  async report(waitSeconds = 0): Promise<Report> {
    const read = await this.readNew(waitSeconds)
    const digest = this.store.load(this.sessionId)
    if (read.newLines.length === 0 && !read.awaitingInput) {
      return { spoken: '', summary: digest.summary, state: read.state, awaitingInput: false }
    }
    const result = await this.model.complete({
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        this.contextMessage(digest),
        {
          role: 'user',
          content:
            `New lines from the session (state: ${read.state}${read.awaitingInput ? ', asking a question' : ''}${read.lostPosition ? ', earlier part of the screen was lost' : ''}):\n` +
            read.newLines.join('\n') +
            (read.awaitingInput ? `\n\nThe session is waiting for the user: start "spoken" with what it asks and the choices; do not call it "working".` : '') +
            `\n\nAnswer as JSON only: {"spoken": "<1-3 Korean sentences for the user>", "summary": "<updated summary of the whole session so far, <= ${SUMMARY_MAX_CHARS} chars>"}`,
        },
      ],
      cacheKey: `session-voice:${this.sessionId}`,
    })
    const parsed = parseReport(result.text ?? '')
    digest.summary = (parsed.summary || digest.summary).slice(0, SUMMARY_MAX_CHARS)
    this.store.save(digest)
    return { spoken: parsed.spoken, summary: digest.summary, state: read.state, awaitingInput: read.awaitingInput }
  }
}

export function parseReport(text: string): { spoken: string; summary: string } {
  const json = text.match(/\{[\s\S]*\}/)?.[0]
  if (json) {
    try {
      const data = JSON.parse(json)
      return { spoken: String(data.spoken ?? '').trim(), summary: String(data.summary ?? '').trim() }
    } catch {
      // fall through: the model did not follow the format
    }
  }
  return { spoken: text.trim(), summary: '' }
}
