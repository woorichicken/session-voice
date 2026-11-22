import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { maskLines, maskSecrets } from '../src/mask.ts'

// Built at run time so the file itself holds nothing key-shaped.
const FAKE_OPENAI = 'sk-' + 'proj' + 'A1b2'.repeat(8)
const FAKE_GITHUB = 'ghp' + '_' + 'Z9'.repeat(15)

test('vendor tokens, headers and NAME=value are hidden', () => {
  const out = maskSecrets(`export OPENAI_API_KEY=${FAKE_OPENAI}\ncurl -H "Authorization: Bearer ${FAKE_GITHUB}"\ndb password: hunter22secret`)
  assert.ok(!out.includes(FAKE_OPENAI))
  assert.ok(!out.includes(FAKE_GITHUB))
  assert.ok(!out.includes('hunter22secret'))
  assert.match(out, /Bearer \[masked\]/)
})

test('private key block keeps the line count', () => {
  const lines = ['before', '-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXktdjEAAAA', '-----END OPENSSH PRIVATE KEY-----', 'after']
  const out = maskLines(lines)
  assert.equal(out.length, lines.length)
  assert.ok(!out.join('\n').includes('b3BlbnNzaC1rZXktdjEAAAA'))
  assert.equal(out[4], 'after')
})

test('home folder is shortened to ~', () => {
  assert.equal(maskSecrets(`${homedir()}/Downloads/x`), '~/Downloads/x')
})

test('ordinary text is untouched', () => {
  const text = '⏺ 12 tests passed — key points: none'
  assert.equal(maskSecrets(text), text)
})

test('a key split across two wrapped rows is masked on both rows', () => {
  const cut = 20
  const rows = [`export OPENAI_API_KEY=${FAKE_OPENAI.slice(0, cut)}`, `${FAKE_OPENAI.slice(cut)} && echo ok`]
  const out = maskLines(rows)
  assert.equal(out.length, 2)
  assert.ok(!out[0].includes(FAKE_OPENAI.slice(5, cut)), `first half leaked: ${out[0]}`)
  assert.ok(!out[1].includes(FAKE_OPENAI.slice(cut, cut + 12)), `second half leaked: ${out[1]}`)
  assert.match(out[1], /&& echo ok$/)
})

test('a bare token split across rows is masked too', () => {
  const rows = ['token: ' + FAKE_GITHUB.slice(0, 12), FAKE_GITHUB.slice(12) + ' done']
  const out = maskLines(rows)
  assert.ok(!out.join('\n').includes(FAKE_GITHUB.slice(12)), out.join(' / '))
})
