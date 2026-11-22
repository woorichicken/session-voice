// Cache check on a REAL agent screen: replays a CLImanger recording of an actual Claude Code session
// (scripts/mock-cli/recordings/*.jsonl, gitignored there) in an ephemeral session of our own, reads
// it every second the way the secretary does, and counts lost positions and missing / repeated lines.
// Prints counts only — the recording's content is not printed.
//
//   node scripts/replay-check.ts [recording] [--speed 1]

import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClimClient } from '../src/clim.ts'
import { DigestStore } from '../src/digest.ts'
import { FakeProvider } from '../src/providers/fake.ts'
import { Secretary } from '../src/secretary.ts'
import { contentLines } from '../src/digest.ts'

const repo = process.env.CLIMANGER_REPO ?? join(homedir(), 'Downloads', 'CLImanger')
const recording = process.argv.find((a, i) => i > 1 && !a.startsWith('--') && process.argv[i - 1] !== '--speed') ?? join(repo, 'scripts/mock-cli/recordings/claude.jsonl')
const speed = Number(process.argv[process.argv.indexOf('--speed') + 1] ?? 1) || 1
const READ_EVERY_MS = 1000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const api = new ClimClient()
const folder = mkdtempSync(join(tmpdir(), 'sv-replay-'))
const replay = join(repo, 'scripts/mock-cli/replay.cjs')
const { session } = await api.openSession({
  path: folder,
  command: `sleep 2; node '${replay}' '${recording}' --speed ${speed} --max-delay 400; echo REPLAY-DONE`,
  name: 'session-voice replay check',
  ephemeral: true,
})
const secretary = new Secretary(session.id, api, new FakeProvider([]), new DigestStore(mkdtempSync(join(tmpdir(), 'sv-replay-digest-'))))

let reads = 0
let lost = 0
const collected: string[] = []
try {
  for (let i = 0; i < 600; i++) {
    await sleep(READ_EVERY_MS)
    const r = await secretary.readNew(0)
    reads++
    if (r.lostPosition) lost++
    collected.push(...r.newLines)
    if (r.newLines.some((l) => l.trim() === 'REPLAY-DONE')) break // exact: the typed command line also contains the word
  }
  const finalLines = contentLines((await api.tail(session.id, 400)).lines).map((l) => l.trim()).filter(Boolean)
  const got = new Map<string, number>()
  for (const l of collected.map((l) => l.trim()).filter(Boolean)) got.set(l, (got.get(l) ?? 0) + 1)
  const want = new Map<string, number>()
  for (const l of finalLines) want.set(l, (want.get(l) ?? 0) + 1)
  let missing = 0
  let repeated = 0
  for (const [line, n] of want) missing += Math.max(0, n - (got.get(line) ?? 0))
  for (const [line, n] of got) repeated += Math.max(0, n - (want.get(line) ?? 0))
  console.log(JSON.stringify({ reads, lostPosition: lost, finalContentLines: finalLines.length, sentLines: collected.length, missing, extraOrRepeated: repeated }))
} finally {
  await api.closeSession(session.id).catch(() => {})
}
