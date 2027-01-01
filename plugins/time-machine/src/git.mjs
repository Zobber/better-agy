/**
 * Isolated git snapshot engine for Time Machine.
 * - Stages tracked, modified, and untracked (non-ignored) files into a per-session
 *   GIT_INDEX_FILE so the user's real index, HEAD, and branches are never modified.
 * - Pins snapshot commits under refs/time-machine/<session>/<id>.
 * - Refuses to overwrite untracked gitignored files via MoveBlocked.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const REF_ROOT = 'refs/time-machine'

const IDENTITY = {
  GIT_AUTHOR_NAME: 'time-machine',
  GIT_AUTHOR_EMAIL: 'time-machine@localhost',
  GIT_COMMITTER_NAME: 'time-machine',
  GIT_COMMITTER_EMAIL: 'time-machine@localhost'
}
const PATHS_PER_CALL = 500
const HEX_SHA_RE = /^[0-9a-f]{40,64}$/i
const STALE_INDEX_LOCK_MS = 15_000
// Disable repo-local hooks, fsmonitor, and submodule recursion so untrusted .git/config cannot execute commands.
const SAFE_GIT_OPTS = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false']

function displayPath (p) {
  const s = String(p)
  if (/^[\w./@+-]+$/.test(s)) return s
  return JSON.stringify(s).replace(/[\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

export class MoveBlocked extends Error {
  /** @param {string[]} paths @param {string} [why] */
  constructor (paths, why) {
    super(why ?? `Refused to overwrite gitignored files not held by any snapshot: ${paths.map(displayPath).join(', ')}`)
    this.name = 'MoveBlocked'
    this.paths = paths
  }
}

function assertSha (value, label = 'revision') {
  if (typeof value !== 'string' || !HEX_SHA_RE.test(value)) {
    throw new Error(`Invalid git ${label}: ${String(value)}`)
  }
  return value
}

function runGit (args, opts = {}) {
  const { raw = false, ...execOpts } = opts
  const out = execFileSync('git', [...SAFE_GIT_OPTS, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...execOpts
  })
  return raw ? out : out.trim()
}

function runGitStatus (args, opts = {}) {
  return spawnSync('git', [...SAFE_GIT_OPTS, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...opts
  })
}

export function safeSessionTag (session) {
  // Restrict to [a-zA-Z0-9_-] so git check-ref-format never rejects `..`, leading `.`, or `.lock`.
  const cleaned = String(session || 'default').replace(/[^a-zA-Z0-9_-]/g, '_')
  if (cleaned.length <= 96) return cleaned
  const hash = crypto.createHash('sha256').update(cleaned).digest('hex').slice(0, 12)
  return `${cleaned.slice(0, 83)}_${hash}`
}

/** Remove an orphaned `<index>.lock` only after STALE_INDEX_LOCK_MS so an active git process is never raced. */
function clearStaleIndexLock (repo, now = Date.now()) {
  const lockPath = `${repo.index}.lock`
  try {
    const stat = fs.lstatSync(lockPath)
    if (stat.isFile() && now - stat.mtimeMs >= STALE_INDEX_LOCK_MS) {
      fs.rmSync(lockPath, { force: true })
    }
  } catch {}
}

/**
 * Locate the git repository containing `cwd` and build a per-session isolated index path.
 * Returns null when `cwd` is outside a git repository.
 */
export function locate (cwd, session) {
  try {
    const top = runGit(['rev-parse', '--show-toplevel'], { cwd })
    const gitDir = runGit(['rev-parse', '--absolute-git-dir'], { cwd })
    const tag = safeSessionTag(session)
    return { top, gitDir, session: tag, index: path.join(gitDir, `time-machine-${tag}.index`) }
  } catch {
    return null
  }
}

function indexEnv (repo, extra = {}) {
  return { ...process.env, GIT_INDEX_FILE: repo.index, ...extra }
}

function resolveHead (repo) {
  const res = runGitStatus(['rev-parse', '--verify', 'HEAD'], { cwd: repo.top })
  return res.status === 0 ? res.stdout.trim() : null
}

function readSeededHead (repo) {
  try {
    const val = fs.readFileSync(`${repo.index}.head`, 'utf8').trim()
    return HEX_SHA_RE.test(val) ? val : null
  } catch {
    return null
  }
}

function writeSeededHead (repo, head) {
  const sidecar = `${repo.index}.head`
  if (!head) {
    try { fs.rmSync(sidecar, { force: true }) } catch {}
    return
  }
  try { fs.writeFileSync(sidecar, `${head}\n`, { mode: 0o600 }) } catch {}
}

/**
 * Stage the entire working tree (tracked + untracked non-ignored files) into the isolated
 * session index and return its git tree SHA without creating a commit or ref.
 */
export function captureTree (repo) {
  clearStaleIndexLock(repo)
  const env = indexEnv(repo, IDENTITY)
  const head = resolveHead(repo)
  const hasIndex = fs.existsSync(repo.index)
  const seededHead = hasIndex ? readSeededHead(repo) : null

  // Check cached ignored paths BEFORE `git add -A` so newly gitignored files never leak blobs into Git.
  let hasIgnored = false
  if (hasIndex && seededHead) {
    const chk = runGitStatus(
      ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard', `--with-tree=${seededHead}`],
      { cwd: repo.top, env }
    )
    hasIgnored = chk.status !== 0 || Boolean(chk.stdout)
  }

  if (head === null) {
    runGit(['read-tree', '--empty'], { cwd: repo.top, env })
    writeSeededHead(repo, null)
  } else if (!hasIndex || head !== seededHead || hasIgnored) {
    // Seed from the real index once to preserve file stat cache; fall back cleanly on unmerged entries.
    if (!hasIndex) {
      try {
        const realIndex = path.join(repo.gitDir, 'index')
        if (fs.existsSync(realIndex)) fs.copyFileSync(realIndex, repo.index)
      } catch {}
    }
    const merged = runGitStatus(['read-tree', '-m', head], { cwd: repo.top, env })
    if (merged.status !== 0) {
      runGit(['read-tree', head], { cwd: repo.top, env })
    }
    writeSeededHead(repo, head)
  }

  runGit(['add', '-A', '--', '.'], { cwd: repo.top, env })
  return runGit(['write-tree'], { cwd: repo.top, env })
}

/**
 * Capture the entire working tree (tracked + untracked non-ignored files) as an orphan-free
 * commit pinned under refs/time-machine/<session>/<id>.
 */
export function snapshot (repo, id, message, precomputedTree = null) {
  const env = indexEnv(repo, IDENTITY)
  const head = resolveHead(repo)
  const tree = precomputedTree || captureTree(repo)
  const commitArgs = ['commit-tree', tree]
  if (head) commitArgs.push('-p', head)
  commitArgs.push('-m', message || `snapshot #${id}`)

  const commit = runGit(commitArgs, { cwd: repo.top, env })
  const ref = `${REF_ROOT}/${repo.session}/${id}`
  runGit(['update-ref', '--no-deref', ref, commit], { cwd: repo.top })
  return { commit, tree, ref }
}

/** Remove a snapshot ref cleanly (used when rolling back an unused backup ref). */
export function deleteRef (repo, ref) {
  if (!ref || !String(ref).startsWith(`${REF_ROOT}/`)) return
  runGitStatus(['update-ref', '--no-deref', '-d', ref], { cwd: repo.top })
}

/** Resolve the tree SHA of a snapshot commit. */
export function treeOf (repo, commit) {
  const sha = assertSha(commit, 'commit')
  return runGit(['rev-parse', `${sha}^{tree}`], { cwd: repo.top })
}

/** Check whether a commit object still exists in the git repository. */
export function commitExists (repo, commit) {
  if (typeof commit !== 'string' || !HEX_SHA_RE.test(commit)) return false
  return runGitStatus(['cat-file', '-e', `${commit}^{commit}`], { cwd: repo.top }).status === 0
}

/** Return the set of numeric snapshot IDs currently pinned under refs/time-machine/<session>/. */
export function listSessionRefIds (repo, sessionTag = repo.session) {
  const prefix = `${REF_ROOT}/${safeSessionTag(sessionTag)}/`
  const res = runGitStatus(['for-each-ref', '--format=%(refname)', prefix], { cwd: repo.top })
  const ids = new Set()
  if (res.status !== 0 || !res.stdout.trim()) return ids
  for (const ref of res.stdout.trim().split('\n')) {
    const id = Number(ref.slice(prefix.length))
    if (Number.isInteger(id)) ids.add(id)
  }
  return ids
}

/** Count changed files between two snapshot commits. */
export function diffStat (repo, fromCommit, toCommit) {
  if (!fromCommit || !toCommit || fromCommit === toCommit) return { filesChanged: 0, files: [] }
  const fromSha = assertSha(fromCommit, 'fromCommit')
  const toSha = assertSha(toCommit, 'toCommit')
  const raw = runGit(['diff', '--name-only', '--no-renames', '-z', fromSha, toSha, '--'], { cwd: repo.top, raw: true })
  const files = raw ? raw.split('\0').filter(Boolean) : []
  return { filesChanged: files.length, files }
}

function collectCollisionCandidates (addedPaths) {
  const candidates = new Set()
  for (const p of addedPaths) {
    candidates.add(p)
    // Include ancestor prefixes so file-vs-directory conflicts with an ignored file are caught.
    let idx = p.indexOf('/')
    while (idx > 0) {
      candidates.add(p.slice(0, idx))
      idx = p.indexOf('/', idx + 1)
    }
  }
  return [...candidates]
}

/**
 * Transition the working tree from `fromCommit` to `toCommit` without modifying HEAD or the
 * user's staging area. Aborts with MoveBlocked if any added target file would clobber an
 * existing gitignored file on disk.
 */
export function move (repo, fromCommit, toCommit) {
  const fromTree = treeOf(repo, fromCommit)
  const toTree = treeOf(repo, toCommit)
  if (fromTree === toTree) return []

  clearStaleIndexLock(repo)
  const env = indexEnv(repo)
  // Seed isolated index with fromTree first so ignore/untracked checks reflect fromTree, not the user's real index.
  runGit(['read-tree', fromTree], { cwd: repo.top, env })
  runGitStatus(['update-index', '-q', '--refresh'], { cwd: repo.top, env })

  // Only files added between fromTree and toTree can collide with an untracked gitignored file.
  const addedRaw = runGit(['diff', '--name-only', '--diff-filter=A', '--no-renames', '-z', fromTree, toTree, '--'], { cwd: repo.top, raw: true })
  const added = addedRaw ? addedRaw.split('\0').filter(Boolean) : []

  if (added.length > 0) {
    const ignoreCase = runGitStatus(['config', '--bool', '--default=false', 'core.ignorecase'], { cwd: repo.top }).stdout?.trim() === 'true'
    const prefix = ignoreCase ? ':(literal,icase)' : ':(literal)'
    const candidates = collectCollisionCandidates(added)
    const check = runGitStatus(['check-ignore', '--no-index', '-z', '--stdin'], {
      cwd: repo.top,
      env,
      input: `${candidates.join('\0')}\0`
    })
    if (check.status !== 0 && check.status !== 1) {
      throw new Error(`git check-ignore failed: ${check.stderr || `exit ${check.status}`}`)
    }
    const ignored = new Set(check.stdout ? check.stdout.split('\0').filter(Boolean) : [])
    // Only paths in `added` itself (files to be created by toTree) can collide with an existing
    // non-ignored directory holding ignored files; ancestor dirs are already checked by check-ignore.
    const checkTargets = new Set(ignored)
    for (const candidate of added) {
      if (checkTargets.has(candidate)) continue
      try {
        if (fs.lstatSync(path.join(repo.top, candidate)).isDirectory()) {
          checkTargets.add(candidate)
        }
      } catch {}
    }
    const targets = [...checkTargets]
    const blocked = []
    for (let i = 0; i < targets.length; i += PATHS_PER_CALL) {
      const slice = targets.slice(i, i + PATHS_PER_CALL).map(p => `${prefix}${p}`)
      const ls = runGitStatus(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...slice], { cwd: repo.top, env })
      if (ls.status === 0 && ls.stdout) {
        blocked.push(...ls.stdout.split('\0').filter(Boolean))
      }
    }
    if (blocked.length > 0) throw new MoveBlocked([...new Set(blocked)])
  }

  const changed = diffStat(repo, fromTree, toTree).files
  runGit(['read-tree', '-m', '-u', fromTree, toTree], { cwd: repo.top, env })
  return changed
}

/** Delete refs/time-machine/* commits older than maxAgeDays and clean up orphaned index files. */
export function pruneRefs (repo, maxAgeDays = 14, nowMs = Date.now()) {
  const res = runGitStatus(['for-each-ref', '--format=%(refname) %(objectname) %(committerdate:unix) %(symref)', REF_ROOT], { cwd: repo.top })
  if (res.status !== 0 || !res.stdout.trim()) return 0
  const maxAgeMs = Math.max(0, maxAgeDays) * 24 * 60 * 60 * 1000
  const toDelete = res.stdout
    .trim()
    .split('\n')
    .map(line => line.split(' '))
    .filter(([, oid, unix, symref]) => !symref && oid && unix && nowMs - Number(unix) * 1000 >= maxAgeMs)

  if (toDelete.length === 0) return 0
  // Use --no-deref and expected OID (CAS) so symrefs or concurrently updated refs are never deleted.
  const del = runGitStatus(['update-ref', '--no-deref', '--stdin'], {
    cwd: repo.top,
    input: toDelete.map(([ref, oid]) => `delete ${ref} ${oid}\n`).join('')
  })
  if (del.status !== 0) return 0

  // Remove orphaned isolated index files (and .head sidecars) for sessions with no remaining non-symref snapshots.
  const remaining = runGitStatus(['for-each-ref', '--format=%(refname) %(symref)', REF_ROOT], { cwd: repo.top })
  if (remaining.status !== 0) return toDelete.length
  const activeSessions = new Set()
  if (remaining.stdout.trim()) {
    for (const line of remaining.stdout.trim().split('\n')) {
      const [ref, symref] = line.split(' ')
      if (symref) continue
      const parts = ref.slice(REF_ROOT.length + 1).split('/')
      if (parts[0]) activeSessions.add(parts[0])
    }
  }
  try {
    for (const entry of fs.readdirSync(repo.gitDir)) {
      const m = entry.match(/^time-machine-(.+)\.index(?:\.(?:head|lock))?$/)
      if (m && !activeSessions.has(m[1])) {
        const full = path.join(repo.gitDir, entry)
        try {
          const stat = fs.lstatSync(full)
          // Skip very recent files (<60s) so an active first captureTree() is never raced.
          if (nowMs - stat.mtimeMs >= 60_000) fs.rmSync(full, { force: true })
        } catch {}
      }
    }
  } catch {}

  return toDelete.length
}
