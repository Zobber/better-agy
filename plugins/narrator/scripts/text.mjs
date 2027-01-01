/**
 * Markdown-to-speech sanitizer and lightweight Spanish/English language detector.
 */

const ES_HINTS = /\b(el|la|los|las|que|para|con|por|una|uno|del|se|archivos?|pruebas?|cambios?|listo|hecho)\b/gi
const EN_HINTS = /\b(the|and|for|with|from|that|this|files?|tests?|changes?|updated|created|fixed|passed)\b/gi

/** Strip CommonMark fenced code blocks (backticks or tildes of >= 3 chars, including unclosed fences). */
function withoutCodeBlocks (markdown) {
  if (!markdown.includes('```') && !markdown.includes('~~~')) return markdown
  let fence = ''
  return markdown.split('\n').filter(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (!marker) return !fence
    const run = marker[1]
    const rest = line.slice(marker[0].length)
    if (!fence) {
      // Backticks in the info string indicate inline code, not a fenced block opener.
      if (run.startsWith('`') && rest.includes('`')) return true
      fence = run
    } else if (run[0] === fence[0] && run.length >= fence.length && !rest.trim()) {
      fence = ''
    }
    return false
  }).join('\n')
}

/**
 * Strip code fences, URLs, markdown syntax, HTML tags, and macOS `say` embedded directives
 * (`[[volm ...]]`, `[[slnc ...]]`) for safe natural speech.
 * @param {string} markdown
 * @param {number} [maxChars=350]
 */
export function cleanForSpeech (markdown, maxChars = 350) {
  const limit = Number.isFinite(Number(maxChars)) ? Math.max(100, Math.min(2000, Math.round(Number(maxChars)))) : 350
  let text = withoutCodeBlocks(String(markdown || ''))
  // Also strip paired inline/quoted triple-backtick spans not starting at column 0..3.
  text = text.replace(/```[\s\S]*?```/g, ' ')
  text = text.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
  text = text.replace(/(?:https?|file):\/\/\S+/g, ' ')
  text = text.replace(/<[^>]+>/g, ' ')
  text = text.replace(/^#{1,6}\s+/gm, '')
  text = text.replace(/[*_~`#>|]+/g, '')
  // Strip Apple Speech Synthesis Manager embedded directives AFTER markdown/HTML stripping
  // so patterns like `[*[slnc 60000]*]` or `[<b>[volm 1.0]</b>]` can never reconstruct `[[...]]`.
  text = text.replace(/\[\s*\[[\s\S]*?\]\s*\]/g, ' ').replace(/\[\[|\]\]/g, ' ')
  text = text.replace(/\s+/g, ' ').trim()

  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  if (sentenceEnd > limit * 0.45) return cut.slice(0, sentenceEnd + 1).trim()
  const wordEnd = cut.lastIndexOf(' ')
  const trimmed = (wordEnd > 0 ? cut.slice(0, wordEnd) : cut).trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** Detect Spanish vs English heuristically (used as the language flag on Linux TTS engines). */
export function detectLanguage (text) {
  const s = String(text || '')
  const es = (s.match(ES_HINTS) || []).length + (/[áéíóúñ¿¡]/i.test(s) ? 3 : 0)
  const en = (s.match(EN_HINTS) || []).length
  return es > en ? 'es' : 'en'
}
