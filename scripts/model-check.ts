// One real round with the text model (costs a few cents at most): the secretary hears an instruction,
// sends it to its own ephemeral agent-mock session, and reports what happened.
// Proves the OpenAI provider end to end — tool calls, prompt_cache_key accepted, JSON report.
//
//   node scripts/model-check.ts

import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { ClimClient } from '../src/clim.ts'
import { DigestStore } from '../src/digest.ts'
import { loadEnv } from '../src/env.ts'
import { openAIFromEnv } from '../src/providers/openai.ts'
import { Secretary } from '../src/secretary.ts'

loadEnv()
const repo = process.env.CLIMANGER_REPO ?? join(homedir(), 'Downloads', 'CLImanger')
const mock = join(repo, 'scripts', 'mock-cli', 'agent-mock.cjs')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const api = new ClimClient()
const { session } = await api.openSession({ path: mkdtempSync(join(tmpdir(), 'sv-model-')), command: `node '${mock}' --box --work-ms 600`, name: 'session-voice model check', ephemeral: true })
try {
  for (let i = 0; (await api.tail(session.id, 40)).lines.every((l) => !l.includes('agent-mock ready')); i++) {
    if (i > 40) throw new Error('agent-mock did not start')
    await sleep(500)
  }
  const model = openAIFromEnv()
  const secretary = new Secretary(session.id, api, model, new DigestStore(mkdtempSync(join(tmpdir(), 'sv-model-digest-'))))
  const t0 = Date.now()
  const reply = await secretary.handle('세션에 영어로 "list three primary colors" 라고 그대로 보내줘.')
  console.log(`handle ${Date.now() - t0}ms → ${reply}`)
  await secretary.waitUntilSettled(30_000, 5_000)
  const screen = (await api.tail(session.id, 40)).lines.join('\n')
  assert.match(screen, /ANSWER\[1\]: .*primary colors/i, 'the instruction did not reach the session')
  const t1 = Date.now()
  const report = await secretary.report(0)
  console.log(`report ${Date.now() - t1}ms → ${report.spoken}`)
  assert.ok(report.spoken.length > 0)
  console.log('MODEL CHECK PASSED')
} finally {
  await api.closeSession(session.id).catch(() => {})
}
