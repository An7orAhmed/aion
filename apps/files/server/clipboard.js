import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { httpError } from '../../../core/files.js'
import { IS_MAC } from '../../../core/platform.js'
import { resolve } from './fsbrowse.js'

const run = promisify(execFile)
const BOARD = 'ObjC.import("AppKit");const pb=$.NSPasteboard.generalPasteboard;'
const READ = `function run(){${BOARD}const o=$.NSDictionary.dictionaryWithObjectForKey(true,$.NSPasteboardURLReadingFileURLsOnlyKey);const u=pb.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL),o);const paths=[];for(let i=0;i<(u.isNil()?0:u.count);i++)paths.push(u.objectAtIndex(i).path.js);return JSON.stringify({change:Number(pb.changeCount),paths})}`
const WRITE = `function run(argv){${BOARD}pb.clearContents;const a=$.NSMutableArray.new;argv.forEach(p=>a.addObject($.NSURL.fileURLWithPath(p)));pb.writeObjects(a);const it=pb.pasteboardItems;for(let i=0;i<it.count;i++)it.objectAtIndex(i).stringForType("public.file-url");return String(pb.changeCount)}`
const CLEAR = `function run(){${BOARD}pb.clearContents;return String(pb.changeCount)}`

const jxa = async (script, args = []) => (await run('osascript', ['-l', 'JavaScript', '-e', script, ...args], { timeout: 10000, maxBuffer: 16 * 1024 * 1024 })).stdout.trim()

export async function readClipFiles() {
  if (!IS_MAC) return { supported: false, change: 0, paths: [] }
  const out = JSON.parse(await jxa(READ))
  return { supported: true, change: out.change, paths: out.paths.filter(p => fs.existsSync(p)) }
}

export async function clipInfo() {
  const { supported, change, paths } = await readClipFiles()
  return { supported, change, count: paths.length }
}

export async function copyToClip(body) {
  if (!IS_MAC) return { supported: false, change: 0, count: 0 }
  const items = (Array.isArray(body?.items) ? body.items : []).slice(0, 5000)
  if (!items.length) throw httpError(400, 'Nothing selected')
  const paths = await Promise.all(items.map(async i => (await resolve(i.project, i.path)).target))
  const change = Number(await jxa(WRITE, paths))
  return { supported: true, change, count: paths.length }
}

export const clearClip = async () => IS_MAC ? Number(await jxa(CLEAR)) : 0
