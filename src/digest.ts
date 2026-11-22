// Per-session memory ("session cache"). Two problems it solves:
//  1. Cost: the model should not get the whole screen every time — only what is new since the
//     last read, plus a short rolling summary.
//  2. Continuity: the voice/model conversation can end or reset; what the secretary knows about the
//     session must survive that. So it lives in a file, not in the model's context.
//
// The Control API has no read cursor, and agent TUIs redraw their screen, so "what is new" is found
// by content: the last few content lines we saw are searched for in the new tail.

import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ANCHOR_MAX = 16 // content lines remembered as the "where we stopped" mark
const ANCHOR_MIN = 3 // shorter matches are too likely to be accidental
// Trailing anchor lines may be gone later: a prompt that moved, a half-drawn line, or a question
// dialog that was answered and erased. So the search may ignore any number of them, down to ANCHOR_MIN.
const MAX_NEW_LINES = 200 // cap when the anchor is lost (screen cleared / scrolled past)
const RULE = /^[\s─━-]{8,}$/ // an input-box border line (Claude Code draws two around the prompt)
// Lines that change every redraw and must never be used as an anchor.
const TRANSIENT = [/esc to interrupt/i, /^\s*[✳✻✽✶✢·*]\s+\S+…/, /^\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/]

export interface Digest {
  sessionId: string
  anchor: string[]
  summary: string
  openQuestion: string | null
  lastTask: string | null
  updatedAt: string | null
}

export function emptyDigest(sessionId: string): Digest {
  return { sessionId, anchor: [], summary: '', openQuestion: null, lastTask: null, updatedAt: null }
}

/** Drop the input box and everything under it: it is chrome, redrawn at the bottom every time. */
export function contentLines(lines: string[]): string[] {
  const trimmed = lines.map((l) => l.replace(/\s+$/, ''))
  const rules: number[] = []
  trimmed.forEach((l, i) => {
    if (RULE.test(l) && /[─━]/.test(l)) rules.push(i)
  })
  const cut = rules.length >= 2 ? rules[rules.length - 2] : trimmed.length
  return trimmed.slice(0, cut)
}

const isAnchorable = (line: string) => line.trim() !== '' && !TRANSIENT.some((re) => re.test(line))

/** Last content lines worth remembering as the read position. */
export function makeAnchor(lines: string[]): string[] {
  return contentLines(lines).filter(isAnchorable).slice(-ANCHOR_MAX)
}

export interface NewLines {
  lines: string[]
  /** true when the old position was not found — the caller gets a capped tail instead. */
  lostPosition: boolean
}

/** Lines after the remembered position. First read (no anchor) returns everything. */
export function newLinesSince(anchor: string[], lines: string[]): NewLines {
  const content = contentLines(lines)
  if (anchor.length === 0) return { lines: content.slice(-MAX_NEW_LINES), lostPosition: false }

  const indexed = content.map((text, index) => ({ text, index })).filter((l) => isAnchorable(l.text))
  // Drop as few trailing anchor lines as possible, then take the longest needle; the newest match
  // wins (TUIs repeat lines). Trade-off: if the same 3+ lines appear again later, the later copy wins
  // and the lines between are skipped — rare, and preferred over re-sending the whole screen.
  const minLen = Math.min(ANCHOR_MIN, anchor.length)
  for (let drop = 0; anchor.length - drop >= minLen; drop++) {
    const usable = anchor.slice(0, anchor.length - drop)
    for (let k = usable.length; k >= minLen; k--) {
      const needle = usable.slice(-k)
      for (let start = indexed.length - k; start >= 0; start--) {
        if (needle.every((text, j) => indexed[start + j].text === text)) {
          const after = indexed[start + k - 1].index + 1
          return { lines: content.slice(after), lostPosition: false }
        }
      }
    }
  }
  return { lines: content.slice(-MAX_NEW_LINES), lostPosition: true }
}

export class DigestStore {
  private dir: string
  constructor(dir = join(process.env.SESSION_VOICE_HOME ?? join(homedir(), '.session-voice'), 'sessions')) {
    this.dir = dir
  }

  private file(sessionId: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) throw new Error(`bad session id: ${sessionId}`)
    return join(this.dir, `${sessionId}.json`)
  }

  load(sessionId: string): Digest {
    const path = this.file(sessionId)
    if (!existsSync(path)) return emptyDigest(sessionId)
    return { ...emptyDigest(sessionId), ...JSON.parse(readFileSync(path, 'utf8')) }
  }

  /** Callers store only masked text — the file is a copy of what may go to a model. */
  save(digest: Digest) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const path = this.file(digest.sessionId)
    writeFileSync(path, JSON.stringify({ ...digest, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 })
    chmodSync(path, 0o600)
  }
}
