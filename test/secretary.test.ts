import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClimError, type Output, type Session, type SessionApi, type WaitResult } from '../src/clim.ts'
import { DigestStore } from '../src/digest.ts'
import { FakeProvider, say, toolCall, type Script } from '../src/providers/fake.ts'
import { Secretary, parseReport } from '../src/secretary.ts'

const FAKE_KEY = 'sk-' + 'test' + 'Q7'.repeat(12)

class FakeSession implements SessionApi {
  lines: string[] = ['$ ']
  state: Session['state'] = 'idle'
  awaitingInput = false
  sent: string[] = []
  keys: string[][] = []
  private session(): Session {
    return { id: 's1', name: 'demo', state: this.state, awaitingInput: this.awaitingInput }
  }
  async getSession() { return this.session() }
  async tail(): Promise<Output> { return { session: this.session(), lines: [...this.lines] } }
  async wait(): Promise<WaitResult> { return { session: this.session(), lines: [...this.lines], timedOut: false, waitedMs: 1 } }
  async sendText(_id: string, text: string) {
    if (this.awaitingInput) throw new ClimError(409, 'awaiting_input', 'a question is on screen')
    this.sent.push(text)
    return this.session()
  }
  async sendKeys(_id: string, keys: string[]) { this.keys.push(keys); return this.session() }
}

const make = (script: Script[]) => {
  const api = new FakeSession()
  const model = new FakeProvider(script)
  const store = new DigestStore(mkdtempSync(join(tmpdir(), 'sv-sec-')))
  return { api, model, store, secretary: new Secretary('s1', api, model, store) }
}

test('an instruction goes to the session and is remembered as the last task', async () => {
  const { api, secretary, store } = make([toolCall('send_to_session', { text: 'Fix the failing login test. Done = pnpm test passes.' }), say('보냈어요.')])
  assert.equal(await secretary.handle('로그인 테스트 깨진 거 고쳐줘'), '보냈어요.')
  assert.deepEqual(api.sent, ['Fix the failing login test. Done = pnpm test passes.'])
  assert.match(store.load('s1').lastTask ?? '', /Fix the failing/)
})

test('awaiting_input is handed to the model as a code, and nothing is typed', async () => {
  const { api, model, secretary } = make([toolCall('send_to_session', { text: 'go on' }), say('질문이 떠 있어요.')])
  api.awaitingInput = true
  await secretary.handle('계속해')
  assert.deepEqual(api.sent, [])
  const toolMsg = model.requests[1].messages.find((m) => m.role === 'tool')
  assert.match(toolMsg?.content ?? '', /awaiting_input/)
})

test('answer_question only presses allowed keys', async () => {
  const { api, secretary } = make([toolCall('answer_question', { keys: ['rm -rf /'] }), toolCall('answer_question', { keys: ['1'] }), say('1번 골랐어요.')])
  await secretary.handle('1번으로')
  assert.deepEqual(api.keys, [['1']])
})

test('tool rounds are capped and the last call has no tools', async () => {
  const loop = Array.from({ length: 20 }, () => toolCall('read_session'))
  const { model, secretary } = make([...loop])
  await secretary.handle('상태 봐줘')
  assert.equal(model.requests.length, 7) // 6 tool rounds + 1 forced text
  assert.deepEqual(model.requests.at(-1)?.tools, [])
})

test('secrets on screen never reach the model', async () => {
  const { api, model, secretary } = make([toolCall('read_session'), say('ok'), say('{"spoken":"끝났어요","summary":"done"}')])
  api.lines = ['$ env', `OPENAI_API_KEY=${FAKE_KEY}`, `token ${FAKE_KEY}`, '$ ']
  await secretary.handle('뭐 하고 있어?')
  await secretary.report()
  assert.ok(!JSON.stringify(model.requests).includes(FAKE_KEY))
})

test('report sends only new lines and updates the summary (the cache)', async () => {
  const { api, model, secretary, store } = make([
    say('{"spoken":"테스트 시작했어요","summary":"tests started"}'),
    say('{"spoken":"다 통과했어요","summary":"tests started; all 12 passed"}'),
  ])
  api.lines = ['$ pnpm test', 'running 12 tests', 'test a ... ok', '$ ']
  assert.equal((await secretary.report()).spoken, '테스트 시작했어요')
  api.lines = ['$ pnpm test', 'running 12 tests', 'test a ... ok', 'test b ... ok', '12 passed', '$ ']
  assert.equal((await secretary.report()).spoken, '다 통과했어요')
  const second = model.requests[1].messages.at(-1)?.content ?? ''
  assert.match(second, /12 passed/)
  assert.ok(!second.includes('running 12 tests'), 'old lines were sent again')
  assert.equal(store.load('s1').summary, 'tests started; all 12 passed')
  // Nothing new → no model call at all.
  await secretary.report()
  assert.equal(model.requests.length, 2)
})

test('parseReport falls back to plain text', () => {
  assert.deepEqual(parseReport('그냥 말'), { spoken: '그냥 말', summary: '' })
  assert.deepEqual(parseReport('```json\n{"spoken":"a","summary":"b"}\n```'), { spoken: 'a', summary: 'b' })
})
