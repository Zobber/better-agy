/**
 * Isolated git snapshot engine for Time Machine.
 * - Stages tracked, modified, and untracked (non-ignored) files into a per-session
 *   GIT_INDEX_FILE so the user's real index, HEAD, and branches are never modified.
 * - Pins snapshot commits under refs/time-machine/<session>/<id>.
 * - Refuses to overwrite untracked gitignored files via MoveBlocked.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'

export const REF_ROOT = 'refs/time-machine'

const IDENTITY = {
  GIT_AUTHOR_NAME: 'time-machine',
  GIT_AUTHOR_EMAIL: 'time-machine@localhost',
  GIT_COMMITTER_NAME: 'time-machine',
  GIT_COMMITTER_EMAIL: 'time-machine@localhost'
}
const PATHS_PER_CALL = 500

export class MoveBlocked extends Error {
  /** @param {string[]} paths @param {string} [why] */
  constructor (paths, why) {
    super(why ?? `Refused to overwrite gitignored files not held by any snapshot: ${paths.join(', ')}`)
    this.name = 'MoveBlocked'
    this.paths = paths
  }
}

function runGit (args, opts = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...opts
  }).trim()
}

function runGitStatus (args, opts = {}) {
  return spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...opts
  })
}

function safeSessionTag (session) {
  // Restrict to [a-zA-Z0-9_-] so git check-ref-format never rejects `..`, leading `.`, or `.lock`.
  return String(session || 'default').replace(/[^a-zA-Z0-9_-]/g, '_')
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

/**
 * Stage the entire working tree (tracked + untracked non-ignored files) into the isolated
 * session index and return its git tree SHA without creating a commit or ref.
 */
export function captureTree (repo) {
  const env = indexEnv(repo, IDENTITY)
  // Always reset the isolated index from the working tree so deletions and untracked files are exact.
  const head = resolveHead(repo)
  if (head) {
    runGit(['read-tree', head], { cwd: repo.top, env })
  } else {
    runGit(['read-tree', '--empty'], { cwd: repo.top, env })
  }
  runGit(['add', '-A'], { cwd: repo.top, env })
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
  runGit(['update-ref', ref, commit], { cwd: repo.top })
  return { commit, tree, ref }
}

/** Resolve the tree SHA of a snapshot commit. */
export function treeOf (repo, commit) {
  return runGit(['rev-parse', `${commit}^{tree}`], { cwd: repo.top })
}

/** Check whether a commit object still exists in the git repository. */
export function commitExists (repo, commit) {
  if (!commit) return false
  return runGitStatus(['cat-file', '-e', `${commit}^{commit}`], { cwd: repo.top }).status === 0
}

/** Return the set of numeric snapshot IDs currently pinned under refs/time-machine/<session>/. */
export function listSessionRefIds (repo) {
  const prefix = `${REF_ROOT}/${repo.session}/`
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
  const raw = runGit(['diff', '--name-only', '--no-renames', '-z', fromCommit, toCommit], { cwd: repo.top })
  const files = raw ? raw.split('\0').filter(Boolean) : []
  return { filesChanged: files.length, files }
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

  // Only files added between fromTree and toTree can collide with an untracked gitignored file.
  const addedRaw = runGit(['diff', '--name-only', '--diff-filter=A', '--no-renames', '-z', fromTree, toTree], { cwd: repo.top })
  const added = addedRaw ? addedRaw.split('\0').filter(Boolean) : []

  if (added.length > 0) {
    const check = runGitStatus(['check-ignore', '-z', '--stdin'], {
      cwd: repo.top,
      input: `${added.join('\0')}\0`
    })
    if (check.status !== 0 && check.status !== 1) {
      throw new Error(`git check-ignore failed: ${check.stderr || `exit ${check.status}`}`)
    }
    const ignored = check.stdout ? check.stdout.split('\0').filter(Boolean) : []
    const blocked = []
    for (let i = 0; i < ignored.length; i += PATHS_PER_CALL) {
      const slice = ignored.slice(i, i + PATHS_PER_CALL).map(p => `:(literal)${p}`)
      const ls = runGitStatus(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...slice], { cwd: repo.top })
      if (ls.status === 0 && ls.stdout) {
        blocked.push(...ls.stdout.split('\0').filter(Boolean))
      }
    }
    if (blocked.length > 0) throw new MoveBlocked(blocked)
  }

  const changed = diffStat(repo, fromTree, toTree).files
  const env = indexEnv(repo)
  // Seed isolated index with fromTree and refresh stat cache so read-tree -m -u sees files as up-to-date.
  runGit(['read-tree', fromTree], { cwd: repo.top, env })
  runGitStatus(['update-index', '-q', '--refresh'], { cwd: repo.top, env })
  runGit(['read-tree', '-m', '-u', fromTree, toTree], { cwd: repo.top, env })
  return changed
}

/** Delete refs/time-machine/* commits older than maxAgeDays. */
export function pruneRefs (repo, maxAgeDays = 14, nowMs = Date.now()) {
  const res = runGitStatus(['for-each-ref', '--format=%(refname) %(committerdate:unix)', REF_ROOT], { cwd: repo.top })
  if (res.status !== 0 || !res.stdout.trim()) return 0
  const maxAgeMs = Math.max(0, maxAgeDays) * 24 * 60 * 60 * 1000
  const toDelete = res.stdout
    .trim()
    .split('\n')
    .map(line => line.split(' '))
    .filter(([, unix]) => nowMs - Number(unix) * 1000 >= maxAgeMs)
    .map(([ref]) => ref)

  if (toDelete.length === 0) return 0
  runGitStatus(['update-ref', '--stdin'], {
    cwd: repo.top,
    input: toDelete.map(ref => `delete ${ref}\n`).join('')
  })
  return toDelete.length
}
