/**
 * Workspace file path extractor for Quick Peek.
 * Finds real files referenced in assistant responses while ignoring URLs and non-existent paths.
 */
import fs from 'node:fs'
import path from 'node:path'

// Matches root dotfiles (.gitignore), hidden folders (.github/ci.yml), regular files, and optional :line(-end) suffixes.
const CANDIDATE_RE = /(?:^|[\s(`"'])(\.[A-Za-z0-9_-][A-Za-z0-9_.-]*|[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,10})(?::(\d+)(?:-(\d+))?(?::\d+)?)?(?=$|[\s)`"',:;!?]|\.(?:$|\s))/g

function countLinesFast (filePath, sizeBytes) {
  if (sizeBytes === 0) return 0
  if (sizeBytes > 256 * 1024) return null
  try {
    const content = fs.readFileSync(filePath, 'utf8')
    if (content.includes('\0')) return null
    return content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
  } catch {
    return null
  }
}

function isEscapingPath (rel) {
  return !rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)
}

const MAX_PROBES = 64

/**
 * Scan markdown text for unique existing files relative to `cwd`.
 * @param {string} markdown
 * @param {string} cwd
 * @param {number} [limit=6]
 */
export function extractExistingPaths (markdown, cwd, limit = 6) {
  if (!markdown || !cwd) return []
  // Remove URLs first so path fragments inside https://... are never mistaken for local files.
  const stripped = String(markdown).replace(/(?:https?|file):\/\/\S+/g, ' ')
  const rootDir = path.resolve(cwd)
  let realRoot
  try {
    realRoot = fs.realpathSync(rootDir)
  } catch {
    realRoot = rootDir
  }
  const byRealPath = new Map()
  const results = []
  let probes = 0

  for (const match of stripped.matchAll(CANDIDATE_RE)) {
    if (probes >= MAX_PROBES) break
    const raw = match[1].replace(/^\.\//, '')
    if (!raw) continue
    const parsedLine = match[2] ? Number(match[2]) : null
    const parsedEnd = match[3] ? Number(match[3]) : null
    const line = parsedLine && parsedLine > 0 ? parsedLine : null
    const endLine = line && parsedEnd && parsedEnd >= line ? parsedEnd : null
    if (results.length >= limit && !line) continue

    probes++
    const absPath = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootDir, raw)
    let realPath
    let stat
    try {
      realPath = fs.realpathSync(absPath)
      stat = fs.statSync(realPath)
    } catch {
      continue
    }
    if (!stat.isFile()) continue

    // Resolve symlinks and verify target stays strictly inside the workspace root.
    const realRel = path.relative(realRoot, realPath)
    if (isEscapingPath(realRel)) continue

    const existing = byRealPath.get(realPath)
    if (existing) {
      if (!existing.line && line) {
        existing.line = line
        existing.endLine = endLine
      }
      continue
    }

    if (results.length >= limit) continue

    const relPath = path.relative(rootDir, absPath)
    const item = {
      raw,
      absPath: realPath,
      relPath: isEscapingPath(relPath) ? realRel : relPath,
      sizeBytes: stat.size,
      lines: countLinesFast(realPath, stat.size),
      line,
      endLine
    }
    byRealPath.set(realPath, item)
    results.push(item)
  }
  return results
}
