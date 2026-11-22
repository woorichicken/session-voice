// Settings and the API key live outside the repository: ~/.session-voice/.env (0600).
// Values already in the environment win, so CI or a one-off run can override them.

import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function loadEnv(file = join(process.env.SESSION_VOICE_HOME ?? join(homedir(), '.session-voice'), '.env')) {
  if (!existsSync(file)) return
  if ((statSync(file).mode & 0o077) !== 0) {
    console.warn(`warning: ${file} is readable by others — chmod 600 it`)
  }
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
}
