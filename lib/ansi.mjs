/**
 * Minimal ANSI styling and compact formatting helpers for statusLine output.
 * Zero dependencies; honors NO_COLOR (https://no-color.org/) automatically.
 */

const ANSI_RE = /\x1b\[[0-9;]*m/g

export const COLORS = Object.freeze({
  reset: '0',
  bold: '1',
  dim: '2',
  red: '31',
  green: '32',
  yellow: '33',
  blue: '34',
  magenta: '35',
  cyan: '36',
  gray: '90',
  amber: '38;5;214'
})

/**
 * Wrap text with SGR ANSI codes unless color output is disabled.
 * @param {string} text
 * @param {...(string | { noColor?: boolean })} args
 * @returns {string}
 */
export function style (text, ...args) {
  const last = args.at(-1)
  const opts = typeof last === 'object' && last !== null ? args.pop() : {}
  const noColor = opts.noColor ?? Boolean(process.env.NO_COLOR)
  if (noColor || args.length === 0 || text === '') return text
  return `\x1b[${args.join(';')}m${text}\x1b[0m`
}

/** @param {string} text */
export function stripAnsi (text) {
  return String(text ?? '').replace(ANSI_RE, '')
}

/** Visible column count after removing ANSI escape sequences (double-width emoji aware). */
export function visibleWidth (text) {
  let width = 0
  for (const ch of stripAnsi(text).replace(/[\uFE0E\uFE0F]/g, '')) {
    const cp = ch.codePointAt(0)
    // Count common double-width emoji/clock glyphs (e.g., 🔊, ⏱) as 2 columns to prevent right-align wraps.
    width += (cp >= 0x1F300 && cp <= 0x1FAFF) || (cp >= 0x23F0 && cp <= 0x23FF) ? 2 : 1
  }
  return width
}

/**
 * Render a fixed-width Unicode block bar for a 0..1 ratio.
 * @param {number} ratio
 * @param {number} [cells=10]
 */
export function progressBar (ratio, cells = 10) {
  const width = Math.max(0, Math.floor(Number.isFinite(cells) ? cells : 0))
  if (width === 0) return ''
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const filled = Math.round(clamped * width)
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled))
}

/** Format large token integers concisely (999, 1.3k, 2.4M, 1.5B); rounds halves up and promotes cleanly. */
export function formatCompact (value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return '0'
  const n = Math.floor(num + 0.5)
  if (n < 1_000) return String(n)
  const units = [
    [1_000_000_000, 'B'],
    [1_000_000, 'M'],
    [1_000, 'k']
  ]
  for (let i = 0; i < units.length; i++) {
    const [base, suffix] = units[i]
    if (n >= base) {
      const tenths = Math.floor((n / base) * 10 + 0.5)
      if (tenths >= 10_000 && i > 0) {
        const [nextBase, nextSuffix] = units[i - 1]
        return `${(Math.floor((n / nextBase) * 10 + 0.5) / 10).toFixed(1)}${nextSuffix}`
      }
      return `${(tenths / 10).toFixed(1)}${suffix}`
    }
  }
  return String(n)
}

/** Format countdown seconds into a short human string (45s, 14m, 3h12m, 2d4h). */
export function formatDuration (seconds) {
  const num = Number(seconds)
  if (!Number.isFinite(num) || num <= 0) return '0s'
  const s = Math.round(num)
  if (s < 60) return `${s}s`
  const mins = Math.floor(s / 60)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours < 24) return `${hours}h${String(remMins).padStart(2, '0')}m`
  const days = Math.floor(hours / 24)
  return `${days}d${hours % 24}h`
}
