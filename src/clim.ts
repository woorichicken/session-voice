// CLI Manager Control API client — the only way the secretary touches a session.
// Contract: CLImanger docs/architecture/control-api.md (REST under /v1).
// The token is read from the discovery file and never printed or stored elsewhere.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const CLIENT_NAME = 'session-voice'
const DEFAULT_TAIL_LINES = 120

export interface Session {
  id: string
  name: string
  workspaceName?: string
  state: 'starting' | 'busy' | 'idle' | 'exited'
  awaitingInput: boolean
}

export interface Output {
  session: Session
  lines: string[]
  suggestion?: string | null
}

export interface WaitResult extends Output {
  timedOut: boolean
  waitedMs: number
}

/** A non-2xx answer. `code` is the API's error code (`awaiting_input`, `disconnected`, …). */
export class ClimError extends Error {
  // Plain fields, not constructor parameter properties: Node's type stripping does not support those.
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export interface SessionApi {
  getSession(id: string): Promise<Session>
  tail(id: string, lines?: number): Promise<Output>
  wait(id: string, timeoutMs: number): Promise<WaitResult>
  sendText(id: string, text: string): Promise<Session>
  sendKeys(id: string, keys: string[]): Promise<Session>
}

function readDiscovery(): { url: string; token: string } {
  const home = process.env.CLIMANAGER_HOME ?? join(homedir(), '.climanager')
  const raw = JSON.parse(readFileSync(join(home, 'control-api.json'), 'utf8'))
  if (!raw.url || !raw.token) throw new Error('control-api.json has no url/token — is the Control API on?')
  return { url: raw.url, token: raw.token }
}

export class ClimClient implements SessionApi {
  private url: string
  private token: string

  constructor(discovery = readDiscovery()) {
    this.url = discovery.url
    this.token = discovery.token
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.url + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        'X-Client-Name': CLIENT_NAME,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new ClimError(res.status, data?.error?.code ?? 'unknown', data?.error?.message ?? res.statusText)
    }
    return data as T
  }

  listSessions(query?: string) {
    const q = new URLSearchParams({ scope: 'all', ...(query ? { query } : {}) })
    return this.call<{ sessions: Session[] } | Session[]>('GET', `/v1/sessions?${q}`)
      .then((r) => (Array.isArray(r) ? r : r.sessions))
  }

  getSession(id: string) {
    return this.call<Session>('GET', `/v1/sessions/${encodeURIComponent(id)}`)
  }

  tail(id: string, lines = DEFAULT_TAIL_LINES) {
    return this.call<Output>('GET', `/v1/sessions/${encodeURIComponent(id)}/output?mode=tail&lines=${lines}`)
  }

  wait(id: string, timeoutMs: number) {
    return this.call<WaitResult>('POST', `/v1/sessions/${encodeURIComponent(id)}/wait`, {
      timeoutMs,
      lines: DEFAULT_TAIL_LINES,
    })
  }

  sendText(id: string, text: string) {
    return this.call<Session>('POST', `/v1/sessions/${encodeURIComponent(id)}/input`, { text })
  }

  sendKeys(id: string, keys: string[]) {
    return this.call<Session>('POST', `/v1/sessions/${encodeURIComponent(id)}/input`, { keys })
  }

  // Used only by the live check to make (and later close) its own scratch session.
  openSession(body: Record<string, unknown>) {
    return this.call<{ session: Session }>('POST', '/v1/sessions', body)
  }

  closeSession(id: string) {
    return this.call<{ ok: boolean }>('DELETE', `/v1/sessions/${encodeURIComponent(id)}`)
  }
}
