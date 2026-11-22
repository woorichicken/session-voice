// Live check against the real CLI Manager (Control API on). No model API key needed:
// the model is a scripted FakeProvider, so this proves the session side — send, read, the
// awaiting_input refusal, answering, and that a second report sends only new lines.
//
// It opens ONE ephemeral session of its own in a temp folder, runs CLImanger's agent-mock in it,
// and closes it at the end. It never reads or types into any other session.
//
//   CLIMANGER_REPO=~/Downloads/CLImanger node scripts/live-check.ts

import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { ClimClient } from '../src/clim.ts'
import { DigestStore } from '../src/digest.ts'
import { FakeProvider, say, toolCall } from '../src/providers/fake.ts'
import { Secretary } from '../src/secretary.ts'

const repo = process.env.CLIMANGER_REPO ?? join(homedir(), 'Downloads', 'CLImanger')
const mock = join(repo, 'scripts', 'mock-cli', 'agent-mock.cjs')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const api = new ClimClient()
const folder = mkdtempSync(join(tmpdir(), 'sv-live-'))
const opened = await api.openSession({ path: folder, command: `node '${mock}' --box --work-ms 600`, name: 'session-voice live check', ephemeral: true })
const id = opened.session.id
console.log(`opened ${id.slice(0, 8)} in ${folder}`)

const step = (name: string) => console.log(`✓ ${name}`)
try {
  // Wait for the mock to draw its prompt.
  for (let i = 0; i < 40; i++) {
    const out = await api.tail(id, 40)
    if (out.lines.some((l) => l.includes('agent-mock ready'))) break
    if (i === 39) throw new Error('agent-mock did not start')
    await sleep(500)
  }

  const model = new FakeProvider([
    toolCall('send_to_session', { text: 'hello from the secretary' }), say('보냈어요.'),
    say('{"spoken":"인사를 받았어요.","summary":"greeted"}'),
    toolCall('send_to_session', { text: 'ASK' }), toolCall('read_session', { wait_seconds: 10 }), say('승인을 묻고 있어요.'),
    toolCall('send_to_session', { text: 'this must not be typed' }), say('질문이 먼저예요.'),
    toolCall('answer_question', { keys: ['1'] }), say('1번 골랐어요.'),
    say('{"spoken":"승인됐어요.","summary":"greeted; approved"}'),
  ])
  const store = new DigestStore(mkdtempSync(join(tmpdir(), 'sv-live-digest-')))
  const secretary = new Secretary(id, api, model, store)

  await secretary.handle('인사 보내줘')
  await secretary.waitUntilSettled(30_000, 5_000)
  const first = await secretary.report(0)
  const firstInput = model.requests.at(-1)?.messages.at(-1)?.content ?? ''
  assert.match(firstInput, /ANSWER\[1\]: hello from the secretary/)
  assert.equal(first.spoken, '인사를 받았어요.')
  step('send → session answered → report saw it')

  await secretary.handle('질문 띄워줘')
  const readResult = model.requests.at(-1)?.messages.at(-1)?.content ?? ''
  assert.match(readResult, /"awaitingInput":true/)
  step('read_session reports the question (awaitingInput)')

  await secretary.handle('계속 진행시켜')
  const refusal = model.requests.at(-1)?.messages.at(-1)?.content ?? ''
  assert.match(refusal, /awaiting_input/)
  assert.ok(!(await api.tail(id, 60)).lines.some((l) => l.includes('this must not be typed')))
  step('text while a question is shown → 409 awaiting_input, nothing typed')

  await secretary.handle('1번으로 해')
  await secretary.waitUntilSettled(30_000, 5_000)
  const second = await secretary.report(0)
  const secondInput = model.requests.at(-1)?.messages.at(-1)?.content ?? ''
  if (process.env.SV_DEBUG) console.log('--- second input ---\n' + secondInput + '\n--- anchor ---\n' + JSON.stringify(store.load(id).anchor, null, 1))
  assert.match(secondInput, /APPROVED/)
  assert.ok(!secondInput.includes('ANSWER[1]: hello from the secretary'), 'old lines were sent again')
  assert.equal(second.spoken, '승인됐어요.')
  assert.equal(store.load(id).summary, 'greeted; approved')
  step('answer key → approved; second report carried only new lines (cache)')
  console.log('LIVE CHECK PASSED')
} finally {
  await api.closeSession(id).catch((e) => console.error(`close failed: ${e.message}`))
  console.log(`closed ${id.slice(0, 8)}`)
}
