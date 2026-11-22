#!/usr/bin/env node
// Text mode of the session secretary (voice comes later on top of the same Secretary class).
//
//   node src/cli.ts sessions [query]          list CLI Manager sessions
//   node src/cli.ts report <sessionId> [sec]  read what is new and say it in 1–3 sentences
//   node src/cli.ts attach <sessionId>        talk to the secretary of that session
//
// Model: OPENAI_API_KEY + SV_MODEL (SV_OPENAI_BASE_URL for any OpenAI-compatible server).

import { createInterface } from 'node:readline/promises'
import { ClimClient } from './clim.ts'
import { loadEnv } from './env.ts'
import { openAIFromEnv } from './providers/openai.ts'
import { Secretary } from './secretary.ts'

const SETTLE_MAX_MS = 30 * 60_000 // stop watching a single instruction after 30 minutes

async function main() {
  loadEnv()
  const [command, ...rest] = process.argv.slice(2)
  const api = new ClimClient()

  if (command === 'sessions') {
    for (const s of await api.listSessions(rest[0])) {
      console.log(`${s.id.slice(0, 8)}  ${s.state.padEnd(8)} ${s.awaitingInput ? '?' : ' '} ${s.name}  (${s.workspaceName ?? ''})`)
    }
    return
  }

  const sessionId = await resolveId(api, rest[0])
  const secretary = new Secretary(sessionId, api, openAIFromEnv())

  if (command === 'report') {
    const r = await secretary.report(Number(rest[1] ?? 0))
    console.log(r.spoken || '(새로 생긴 내용 없음)')
    return
  }

  if (command === 'attach') {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    console.log(`세션 ${sessionId.slice(0, 8)} 비서입니다. /report [초], /quit`)
    let watching = false
    for (;;) {
      const line = (await rl.question('> ')).trim()
      if (!line) continue
      if (line === '/quit') break
      if (line.startsWith('/report')) {
        console.log((await secretary.report(Number(line.split(/\s+/)[1] ?? 0))).spoken || '(새로 생긴 내용 없음)')
        continue
      }
      const before = secretary.digest.lastTask
      console.log(await secretary.handle(line))
      // An instruction went out: watch it in the background and report once it settles.
      if (secretary.digest.lastTask !== before && !watching) {
        watching = true
        secretary
          .waitUntilSettled(SETTLE_MAX_MS)
          .then(() => secretary.report(0))
          .then((r) => r.spoken && console.log(`\n[보고] ${r.spoken}`))
          .catch((e) => console.error(`\n[보고 실패] ${e.message}`))
          .finally(() => (watching = false))
      }
    }
    rl.close()
    return
  }

  console.log('usage: sessions [query] | report <id> [sec] | attach <id>')
}

/** Accept a full id or its first 8 characters (what CLI Manager prints in session links). */
async function resolveId(api: ClimClient, given: string | undefined): Promise<string> {
  if (!given) throw new Error('session id required')
  const matches = (await api.listSessions()).filter((s) => s.id === given || s.id.startsWith(given))
  if (matches.length !== 1) throw new Error(matches.length ? `ambiguous id: ${given}` : `no session: ${given}`)
  return matches[0].id
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
