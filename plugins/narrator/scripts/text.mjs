/**
 * Markdown-to-speech sanitizer and lightweight Spanish/English language detector.
 */

const ES_HINTS = /\b(el|la|los|las|que|para|con|por|una|uno|del|se|archivos?|pruebas?|cambios?|listo|hecho)\b/gi
const EN_HINTS = /\b(the|and|for|with|from|that|this|files?|tests?|changes?|updated|created|fixed|passed)\b/gi

/**
 * Strip code fences, URLs, markdown syntax, and collapse whitespace for natural speech.
 * @param {string} markdown
 * @param {number} [maxChars=350]
 */
export function cleanForSpeech (markdown, maxChars = 350) {
  let text = String(markdown || '')
  // Drop fenced code blocks and inline code ticks while keeping readable labels from links.
  text = text.replace(/```[\s\S]*?```/g, ' ')
  text = text.replace(/\[([^\]]+)\]\((?:https?|file):\/\/[^)]+\)/g, '$1')
  text = text.replace(/(?:https?|file):\/\/\S+/g, ' ')
  text = text.replace(/^#{1,6}\s+/gm, '')
  text = text.replace(/[*_~`#>|]+/g, '')
  text = text.replace(/\s+/g, ' ').trim()

  if (text.length <= maxChars) return text
  const cut = text.slice(0, maxChars)
  const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  if (sentenceEnd > maxChars * 0.45) return cut.slice(0, sentenceEnd + 1).trim()
  const wordEnd = cut.lastIndexOf(' ')
  return `${(wordEnd > 0 ? cut.slice(0, wordEnd) : cut).trim()}.`
}

/** Detect Spanish vs English heuristically to pick a matching default OS voice. */
export function detectLanguage (text) {
  const s = String(text || '')
  const es = (s.match(ES_HINTS) || []).length + (/[áéíóúñ¿¡]/i.test(s) ? 3 : 0)
  const en = (s.match(EN_HINTS) || []).length
  return es > en ? 'es' : 'en'
}
