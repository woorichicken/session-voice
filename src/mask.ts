// Everything that leaves this Mac for a model goes through maskSecrets first.
// A terminal screen routinely shows keys (env dumps, curl -H, .env cat), and the model is a cloud API.
// Patterns follow the spirit of CLImanger src/main/maskSecrets.ts: hide the value, keep the shape.

import { homedir, userInfo } from 'node:os'

const MASK = '[masked]'

// Private key blocks: every line of the block becomes MASK so the line count stays the same.
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g

const TOKEN_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI / Anthropic style
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API key
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
]

// Authorization headers: keep the scheme, hide the credential.
const AUTH_HEADER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi

// NAME=value / "name": "value" where the name says it is secret.
const ASSIGNMENT = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)[A-Za-z0-9_]*)(\s*[:=]\s*["']?)([^\s"']{6,})/gi

export function maskSecrets(text: string): string {
  let out = text.replace(PRIVATE_KEY_BLOCK, (block) => block.replace(/[^\n]+/g, MASK))
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, MASK)
  out = out.replace(AUTH_HEADER, (_m, scheme) => `${scheme} ${MASK}`)
  out = out.replace(ASSIGNMENT, (_m, name, sep) => `${name}${sep}${MASK}`)
  // Home folder and account name tell the cloud who the user is; the model does not need them.
  const home = homedir()
  if (home.length > 1) out = out.split(home).join('~')
  const user = userInfo().username
  if (user.length >= 3) out = out.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), '<user>')
  return out
}

// Rules whose secret part may be cut by a terminal's soft wrap: [pattern, where the secret starts in the match].
const WRAP_RULES: [RegExp, (m: RegExpMatchArray) => number][] = [
  ...TOKEN_PATTERNS.map((re): [RegExp, (m: RegExpMatchArray) => number] => [re, () => 0]),
  [AUTH_HEADER, (m) => m[0].length - m[0].replace(/^\S+\s+/, '').length],
  [ASSIGNMENT, (m) => m[1].length + m[2].length],
]

export function maskLines(lines: string[]): string[] {
  // Join first so a key block spanning lines is caught, then split back — same line count.
  const out = maskSecrets(lines.join('\n')).split('\n')
  // A terminal folds long lines without a newline mark, so a key can end on the next row.
  // Check each row joined with the next; a secret crossing the edge is masked on both rows.
  for (let i = 0; i + 1 < out.length; i++) {
    const head = out[i]
    const joined = head + out[i + 1]
    for (const [pattern, secretOffset] of WRAP_RULES) {
      const crossing = [...joined.matchAll(new RegExp(pattern.source, pattern.flags))].find((m) => {
        const start = (m.index ?? 0) + secretOffset(m)
        return start < head.length && (m.index ?? 0) + m[0].length > head.length
      })
      if (!crossing) continue
      const start = (crossing.index ?? 0) + secretOffset(crossing)
      const end = (crossing.index ?? 0) + crossing[0].length
      out[i] = head.slice(0, start) + MASK
      out[i + 1] = MASK + joined.slice(end)
      break
    }
  }
  return out
}
