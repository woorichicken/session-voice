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
