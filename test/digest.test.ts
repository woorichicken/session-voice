import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { contentLines, DigestStore, emptyDigest, makeAnchor, newLinesSince } from '../src/digest.ts'

const RULE = '─'.repeat(40)
// A Claude Code-like screen: content, then the input box between two rules, then a footer.
const screen = (content: string[], box = '❯ ') => [...content, '', RULE, box, RULE, '  ? for shortcuts']

test('the input box and footer are not content', () => {
  assert.deepEqual(contentLines(screen(['a', 'b'])), ['a', 'b', ''])
  assert.deepEqual(contentLines(['plain', 'shell']), ['plain', 'shell'])
})

test('first read returns everything; next read only what came after', () => {
  const first = screen(['⏺ reading files', 'line 1', 'line 2', 'line 3'])
  assert.deepEqual(newLinesSince([], first).lines, ['⏺ reading files', 'line 1', 'line 2', 'line 3', ''])
  const anchor = makeAnchor(first)
  const second = screen(['⏺ reading files', 'line 1', 'line 2', 'line 3', '⏺ done', 'all tests pass'])
  const r = newLinesSince(anchor, second)
  assert.equal(r.lostPosition, false)
  assert.deepEqual(r.lines.filter(Boolean), ['⏺ done', 'all tests pass'])
})

test('nothing new → nothing (even though the box was redrawn with other text)', () => {
  const a = screen(['x1', 'x2', 'x3'])
  assert.deepEqual(newLinesSince(makeAnchor(a), screen(['x1', 'x2', 'x3'], '❯ half-typed')).lines.filter(Boolean), [])
})

test('spinner lines are never the anchor, so a changed spinner does not lose the position', () => {
  const a = screen(['step 1', 'step 2', 'step 3', '✳ Galloping… (8s · ↓ 527 tokens)'])
  const anchor = makeAnchor(a)
  assert.ok(!anchor.some((l) => l.includes('Galloping')))
  const b = screen(['step 1', 'step 2', 'step 3', 'step 4', '✻ Deciphering… (12s)'])
  const r = newLinesSince(anchor, b)
  assert.equal(r.lostPosition, false)
  assert.deepEqual(r.lines.filter(Boolean), ['step 4', '✻ Deciphering… (12s)'])
})

test('screen scrolled past the old position → capped tail and lostPosition', () => {
  const anchor = makeAnchor(screen(['old a', 'old b', 'old c']))
  const r = newLinesSince(anchor, screen(['new 1', 'new 2', 'new 3']))
  assert.equal(r.lostPosition, true)
  assert.deepEqual(r.lines.filter(Boolean), ['new 1', 'new 2', 'new 3'])
})

test('the newest match wins when lines repeat', () => {
  const anchor = ['ok', 'ok', 'ok']
  const r = newLinesSince(anchor, ['ok', 'ok', 'ok', 'mid', 'ok', 'ok', 'ok', 'tail'])
  assert.deepEqual(r.lines, ['tail'])
})

test('digest file is private and survives a new store', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sv-digest-'))
  const store = new DigestStore(dir)
  store.save({ ...emptyDigest('abc-123'), summary: 'hello' })
  assert.equal(new DigestStore(dir).load('abc-123').summary, 'hello')
  assert.equal(statSync(join(dir, 'abc-123.json')).mode & 0o777, 0o600)
  assert.throws(() => store.load('../etc/passwd'))
})

test('a shell prompt that moves down does not lose the position', () => {
  const anchor = makeAnchor(['$ pnpm test', 'running 12 tests', 'test a ... ok', '$ '])
  const r = newLinesSince(anchor, ['$ pnpm test', 'running 12 tests', 'test a ... ok', 'test b ... ok', '12 passed', '$ '])
  assert.equal(r.lostPosition, false)
  assert.deepEqual(r.lines, ['test b ... ok', '12 passed', '$'])
})

test('a question dialog that was answered and erased does not lose the position', () => {
  const dialog = ['Do you want to proceed?', '❯ 1. Yes', '  2. No', 'Esc to cancel']
  const anchor = makeAnchor(['agent ready', '> hello', 'ANSWER[1]: hello', '> ASK', ...dialog])
  const r = newLinesSince(anchor, ['agent ready', '> hello', 'ANSWER[1]: hello', '> ASK', 'APPROVED', '> '])
  assert.equal(r.lostPosition, false)
  assert.deepEqual(r.lines, ['APPROVED', '>'])
})
