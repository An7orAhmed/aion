import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const tokenFile = path.join(os.homedir(), '.kaggle', 'access_token')
const cli = path.join(os.homedir(), '.agent-hub', 'tools', 'kaggle', process.platform === 'win32' ? 'Scripts/kaggle.exe' : 'bin/kaggle')

function readToken() {
  if (process.env.KAGGLE_API_TOKEN) return process.env.KAGGLE_API_TOKEN.trim()
  if (fs.existsSync(tokenFile)) return fs.readFileSync(tokenFile, 'utf8').trim()
  return execFileSync(cli, ['auth', 'print-access-token'], { encoding: 'utf8', timeout: 8000 }).trim().split('\n').pop()
}

process.stdout.write(JSON.stringify({ Authorization: `Bearer ${readToken()}` }))
