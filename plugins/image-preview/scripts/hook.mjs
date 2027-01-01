#!/usr/bin/env node
/**
 * PreInvocation hook for image-preview.
 * Scans `<artifactDirectoryPath>/.user_uploaded/` for newly pasted images and emits a
 * compact zero-context `user_markdown` card with clickable `file://` links and metadata.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { inspectImage } from './inspect.mjs'
import { ALLOWED_IMAGE_EXTS, formatSize } from './render.mjs'

const MAX_ITEMS = 6
const MAX_INSPECT_PER_TURN = 24
const MAX_SEEN = 500
const MAX_STDIN_BYTES = 2 * 1024 * 1024

function readStdinBounded () {
  const chunks = []
  let total = 0
  let eagainRetries = 0
  const buf = Buffer.allocUnsafe(64 * 1024)
  const sleepArr = new Int32Array(new SharedArrayBuffer(4))
  while (total < MAX_STDIN_BYTES) {
    let n
    try {
      n = fs.readSync(0, buf, 0, Math.min(buf.length, MAX_STDIN_BYTES - total), null)
      eagainRetries = 0
    } catch (err) {
      if (err?.code === 'EAGAIN' && eagainRetries < 20) {
        eagainRetries++
        Atomics.wait(sleepArr, 0, 0, 5)
        continue
      }
      break
    }
    if (n <= 0) break
    chunks.push(Buffer.from(buf.subarray(0, n)))
    total += n
  }
  return Buffer.concat(chunks).toString('utf8').trim()
}

function defaultDataDir () {
  return process.env.PLUGIN_DATA || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'plugin_data', 'image-preview')
}

function sessionHash (key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16)
}

function loadSeen (filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter(v => typeof v === 'string') : []
  } catch {
    return []
  }
}

function escapeMdLabel (text) {
  return String(text).replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '').replace(/[[\]\\]/g, '\\$&')
}

function saveSeenAtomic (filePath, names) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.writeFileSync(tmp, JSON.stringify(names), { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, filePath)
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    throw err
  }
}

/**
 * Inspect newly uploaded images for this session and build a zero-context UI card.
 * @param {{ conversationId?: string, artifactDirectoryPath?: string, invocationNum?: number | string }} payload
 * @param {{ dataDir?: string }} [options]
 */
export function handlePreInvocation (payload, options = {}) {
  if (Number(payload?.invocationNum) > 0) return {}
  const artifactDir = typeof payload?.artifactDirectoryPath === 'string' ? payload.artifactDirectoryPath : ''
  if (!artifactDir) return {}

  const uploadedDir = path.join(artifactDir, '.user_uploaded')
  let entries
  try {
    // Reject symlinked .user_uploaded directories so hooks stay confined to artifactDir.
    if (!fs.lstatSync(uploadedDir).isDirectory()) return {}
    entries = fs.readdirSync(uploadedDir)
  } catch {
    return {}
  }

  const dataDir = options.dataDir || defaultDataDir()
  const sessionKey = typeof payload?.conversationId === 'string' && payload.conversationId ? payload.conversationId : artifactDir
  const seenFile = path.join(dataDir, 'seen', `${sessionHash(sessionKey)}.json`)
  const currentSet = new Set(entries)
  // Prune deleted files from seenList rather than evicting still-present files past MAX_SEEN.
  const seenList = loadSeen(seenFile).filter(name => currentSet.has(name))
  const seen = new Set(seenList)

  const added = []
  const newNames = []
  let inspected = 0

  for (const name of entries.sort()) {
    if (seen.has(name)) continue
    if (inspected >= MAX_INSPECT_PER_TURN) break
    const ext = path.extname(name).toLowerCase()
    if (!ALLOWED_IMAGE_EXTS.has(ext)) continue
    const absPath = path.join(uploadedDir, name)
    let stat
    try {
      // lstatSync avoids following symlinks dropped inside .user_uploaded.
      stat = fs.lstatSync(absPath)
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    inspected++
    let meta
    try {
      meta = inspectImage(absPath)
    } catch {
      continue
    }
    if (meta.format === 'UNKNOWN') {
      newNames.push(name)
      continue
    }
    newNames.push(name)
    added.push({ name, absPath, meta })
  }

  if (newNames.length > 0) {
    try {
      saveSeenAtomic(seenFile, [...seenList, ...newNames])
    } catch {
      // Still emit the card if PLUGIN_DATA is temporarily unwritable.
    }
  }

  if (added.length === 0) return {}

  const shown = added.slice(-MAX_ITEMS)
  const items = shown.map(({ name, absPath, meta }) => {
    const dims = meta.width && meta.height ? `${meta.width}×${meta.height} · ${meta.aspectRatio}` : 'unknown dimensions'
    const url = pathToFileURL(absPath).href.replace(/\(/g, '%28').replace(/\)/g, '%29')
    return `[${escapeMdLabel(name)}](${url}) *(${meta.format} · ${dims} · ${formatSize(meta.sizeBytes)})*`
  })
  const extra = added.length > shown.length ? ` *(+${added.length - shown.length} more)*` : ''
  const singlePath = shown[0].absPath
  // Reject shell-expanding metacharacters inside double-quoted QuickLook tip commands.
  const safeTipPath = /[`"$\\!\x00-\x1f\x7f]/.test(singlePath) ? null : singlePath
  const tip = added.length === 1 && safeTipPath
    ? ` · QuickLook: \`/preview "${safeTipPath}" --open\``
    : ' · QuickLook: `/preview <path> --open`'

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: `🖼 **Image Preview:** ${items.join(' · ')}${extra}${tip}` }
        }
      }
    ]
  }
}

function isDirectRun () {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectRun()) {
  let out = {}
  try {
    const raw = readStdinBounded()
    if (raw) out = handlePreInvocation(JSON.parse(raw))
  } catch {
    out = {}
  }
  process.stdout.write(`${JSON.stringify(out)}\n`)
  process.exit(0)
}
