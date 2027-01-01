/**
 * Interactive landing page controller for better-agy.
 * Features: pixel-art orbital mascot, multi-plugin prompt/CLI installer builder,
 * reactive live statusLine preview, interactive demos for all 11 plugins,
 * and a native <dialog> slide-over Docs/Source reader with progressive fallbacks.
 */
import { CATALOG, SITE_VERSION } from './catalog.js'
import { SITE_CONFIG } from './config.js'

const $ = (sel, root = document) => root.querySelector(sel)
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

// ── Wire centralized links & metadata ─────────────────────────────────────
$('#nav-repo').href = SITE_CONFIG.repoUrl
$('#footer-repo').href = SITE_CONFIG.repoUrl
$('#author-link').href = SITE_CONFIG.authorUrl
$('#author-link').textContent = SITE_CONFIG.authorHandle
if (SITE_VERSION) $('#topbar-version').textContent = `v${SITE_VERSION}`
$('#specs-count').textContent = `${CATALOG.length} plugins`

// ── Pixel-art orbital mascot ("Agy") ──────────────────────────────────────
const mascot = $('#mascot')
const stage = $('#title-stage')

function drawOrb ({ eyes = 'open', pulse = false, ring = 0 } = {}) {
  const eyeLeft = eyes === 'left' ? 5 : eyes === 'right' ? 7 : 6
  const eyeRight = eyes === 'left' ? 8 : eyes === 'right' ? 10 : 9
  const ringPath = ring === 1
    ? 'M1 9h3v1H1zM12 6h3v1h-3zM2 10h12v1H2z'
    : 'M1 10h3v1H1zM12 5h3v1h-3zM2 11h12v1H2z'
  const glow = pulse ? '#e0f2fe' : '#38bdf8'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 14')
  const paths = [
    ['#a78bfa', ringPath],
    [glow, 'M5 2h6v1H5zM4 3h8v1H4zM3 4h10v6H3zM4 10h8v1H4zM5 11h6v1H5z'],
    ['#e0f2fe', 'M5 4h2v1H5z'],
    ['#07090d', `M${eyeLeft} 6h1v2h-1zM${eyeRight} 6h1v2h-1z`]
  ]
  for (const [fill, d] of paths) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('fill', fill)
    p.setAttribute('d', d)
    svg.appendChild(p)
  }
  return svg
}

function initMascot () {
  let reduce = false
  try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches } catch {}
  let x = 0; let y = 0; let dir = 1; let range = 140; let last = 0; let frame = 0; let hopAt = 0; let poseKey = ''
  let audioCtx

  const setPose = opts => {
    const key = `${opts.eyes || 'open'}:${opts.pulse ? 1 : 0}:${opts.ring || 0}`
    if (key !== poseKey) {
      mascot.replaceChildren(drawOrb(opts))
      poseKey = key
    }
  }

  const measure = () => { range = Math.max(0, stage.clientWidth - mascot.offsetWidth) }
  measure()
  if ('ResizeObserver' in window) new ResizeObserver(measure).observe(stage)

  function chime () {
    try {
      audioCtx ??= new AudioContext()
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
      const now = audioCtx.currentTime
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(440, now)
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.12)
      gain.gain.setValueAtTime(0.05, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
      osc.connect(gain).connect(audioCtx.destination)
      osc.start(now)
      osc.stop(now + 0.18)
    } catch {}
  }

  function tick (now) {
    const dt = last ? Math.min(now - last, 100) / 1000 : 0
    last = now

    if (hopAt) {
      const t = now - hopAt
      if (t < 460) {
        const p = t / 460
        y = reduce ? 0 : -18 * Math.sin(p * Math.PI)
        setPose({ pulse: true, ring: 1 })
      } else {
        hopAt = 0
        y = 0
        if (reduce) { setPose({}); frame = 0; return }
      }
    } else if (!reduce) {
      x += dir * 24 * dt
      if (x >= range || x <= 0) {
        x = Math.min(Math.max(x, 0), range)
        dir = -dir
      }
      y = Math.sin(now / 360) * 2.5
      setPose({ eyes: dir > 0 ? 'right' : 'left', ring: Math.floor(now / 320) % 2 })
    }
    mascot.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
    frame = requestAnimationFrame(tick)
  }

  const start = () => { if (!frame) { last = 0; frame = requestAnimationFrame(tick) } }
  const stop = () => { cancelAnimationFrame(frame); frame = 0 }

  mascot.addEventListener('click', () => {
    hopAt = performance.now()
    chime()
    start()
  })

  setPose({})
  if (!reduce) {
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop())).observe(stage)
    } else {
      start()
    }
  }
}

// ── Pixel-art plugin icons ────────────────────────────────────────────────
const ICON_PATHS = {
  'context-meter': [['#38bdf8', 'M2 5h12v6H2z'], ['#07090d', 'M3 6h10v4H3z'], ['#fbbf24', 'M4 7h6v2H4z'], ['#64748b', 'M10 7h2v2h-2z']],
  'token-meter': [['#38bdf8', 'M4 3h2v10H4zM3 4h4v1H3zM2 5h6v1H2z'], ['#34d399', 'M10 3h2v10h-2zM9 11h4v1H9zM8 10h6v1H8z']],
  'sub-meter': [['#34d399', 'M4 2h8v1H4zM2 4h2v2H2zM12 4h2v2h-2zM1 6h1v6H1zM14 6h1v6h-1zM2 12h12v1H2z'], ['#38bdf8', 'M7 7h2v2H7zM9 5h2v2H9z']],
  'time-machine': [['#a78bfa', 'M4 2h8v1H4zM2 4h2v2H2zM12 4h2v8h-2zM4 13h8v1H4zM2 10h2v2H2z'], ['#38bdf8', 'M1 3h4v1H1zM2 4h2v2H2zM7 5h2v4H7zM9 8h2v2H9z']],
  after: [['#38bdf8', 'M3 2h10v2H3zM3 12h10v2H3zM5 4h6v2H5zM7 6h2v4H7zM5 10h6v2H5z'], ['#fbbf24', 'M6 11h4v1H6z']],
  narrator: [['#38bdf8', 'M2 6h3v4H2zM5 5h2v6H5zM7 3h2v10H7z'], ['#a78bfa', 'M10 6h1v4h-1zM12 4h1v8h-1zM14 3h1v10h-1z']],
  commit: [['#34d399', 'M7 1h2v14H7zM5 3h6v3H5zM5 10h6v3H5z'], ['#38bdf8', 'M9 7h4v2H9zM11 5h3v3h-3z']],
  'use-flash': [['#fbbf24', 'M8 1h4v2H8zM6 3h4v3H6zM4 6h8v2H4zM7 8h4v3H7zM5 11h4v3H5zM4 14h2v1H4z']],
  'think-hard': [['#a78bfa', 'M5 2h6v1H5zM4 3h8v5H4zM5 8h6v2H5z'], ['#fbbf24', 'M6 11h4v2H6zM7 13h2v1H7zM2 4h1v2H2zM13 4h1v2h-1z']],
  'quick-peek': [['#38bdf8', 'M4 4h8v1H4zM2 6h12v4H2zM4 11h8v1H4z'], ['#07090d', 'M6 6h4v4H6z'], ['#e0f2fe', 'M7 7h2v2H7z']],
  'image-preview': [['#38bdf8', 'M2 3h12v10H2z'], ['#07090d', 'M3 4h10v8H3z'], ['#fbbf24', 'M5 5h2v2H5z'], ['#34d399', 'M4 10h8v1H4zM6 8h4v2H6zM9 9h3v1H9z']]
}

function makePluginIcon (name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('class', 'plugin-icon')
  svg.setAttribute('aria-hidden', 'true')
  for (const [fill, d] of (ICON_PATHS[name] || [['#38bdf8', 'M3 3h10v10H3z']])) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('fill', fill)
    p.setAttribute('d', d)
    svg.appendChild(p)
  }
  return svg
}

function makeUseIcon (id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `#${id}`)
  svg.appendChild(use)
  return svg
}

function el (tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k === 'className') node.className = v
    else if (k === 'textContent') node.textContent = v
    else if (k === 'role' || k.startsWith('data-') || k.startsWith('aria-')) node.setAttribute(k, v)
    else node[k] = v
  }
  for (const c of children) {
    if (typeof c === 'string') node.appendChild(document.createTextNode(c))
    else if (c) node.appendChild(c)
  }
  return node
}

// ── Clipboard helper ──────────────────────────────────────────────────────
function announceStatus (msg) {
  const live = $('#live-status')
  if (!live) return
  live.textContent = ''
  requestAnimationFrame(() => { live.textContent = msg })
}

async function copyText (text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.className = 'copy-fallback'
      // Append inside an open modal <dialog> so top-layer inertness never blocks selection.
      const host = reader?.open ? reader : document.body
      host.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

const flashTimers = new WeakMap()
const flashTokens = new WeakMap()

function cancelFlash (btn, restoreLabel) {
  flashTokens.set(btn, (flashTokens.get(btn) || 0) + 1)
  const prev = flashTimers.get(btn)
  if (prev) clearTimeout(prev)
  flashTimers.delete(btn)
  if (restoreLabel !== undefined) btn.textContent = restoreLabel
  delete btn.dataset.origLabel
}

async function flashButton (btn, text, successLabel, getRestoreLabel) {
  const token = (flashTokens.get(btn) || 0) + 1
  flashTokens.set(btn, token)
  if (!btn.dataset.origLabel) btn.dataset.origLabel = getRestoreLabel ? getRestoreLabel() : btn.textContent
  const prev = flashTimers.get(btn)
  if (prev) clearTimeout(prev)
  const ok = await copyText(text)
  if (flashTokens.get(btn) !== token) return
  const stale = flashTimers.get(btn)
  if (stale) clearTimeout(stale)
  btn.textContent = ok ? successLabel : 'Copy failed'
  announceStatus(ok ? 'Copied to clipboard.' : 'Copy failed.')
  flashTimers.set(btn, setTimeout(() => {
    if (flashTokens.get(btn) !== token) return
    const label = getRestoreLabel ? getRestoreLabel() : btn.dataset.origLabel
    if (label !== undefined) btn.textContent = label
    delete btn.dataset.origLabel
    flashTimers.delete(btn)
  }, 1500))
}

// ── Installer state & command builder ─────────────────────────────────────
const state = {
  selected: new Set(CATALOG.map(p => p.name)),
  statusline: true,
  title: false,
  mode: 'prompt' // 'prompt' | 'terminal'
}

function buildTerminalCommand (names, { statusline = state.statusline, title = state.title } = {}) {
  const safeNames = names.filter(n => /^[a-z0-9-]+$/.test(n))
  const allSelected = safeNames.length === CATALOG.length
  const targets = allSelected ? ['all'] : safeNames
  const flags = []
  if (statusline) flags.push('--statusline')
  if (title) flags.push('--title')
  const args = [...targets, ...flags].join(' ')
  return `curl -fsSL '${SITE_CONFIG.installScriptUrl}' | sh -s -- ${args}`
}

function buildInstallPrompt (names, opts = {}) {
  const one = names.length === 1
  const cmd = buildTerminalCommand(names, opts)
  return [
    `Install ${one ? 'this better-agy plugin' : 'these better-agy plugins'} for Antigravity (${SITE_CONFIG.repoUrl}) by running:`,
    '',
    cmd,
    '',
    `Then run \`agy plugin list\` to confirm ${one ? 'it is' : 'they are'} enabled and remind me to restart agy so ${one ? 'it loads' : 'they load'}.`
  ].join('\n')
}

let lastStatusLineKey = ''

function renderLiveStatusLine () {
  const slPlugins = ['sub-meter', 'token-meter', 'after', 'time-machine', 'narrator', 'context-meter']
  const key = `${state.statusline ? 1 : 0}:${slPlugins.map(n => (state.selected.has(n) ? 1 : 0)).join('')}`
  if (key === lastStatusLineKey) return
  lastStatusLineKey = key

  const container = $('#live-statusline')
  const parts = []
  if (state.selected.has('sub-meter')) {
    parts.push(el('span', {}, [
      el('span', { className: 'c-dim', textContent: 'quota ' }),
      el('span', { className: 'c-green', textContent: '7d ██████░░ 78% (2d3h)' }),
      el('span', { className: 'c-dim', textContent: ' · ' }),
      el('span', { className: 'c-yellow', textContent: '5h ███░░░░░ 42% (2h37m)' })
    ]))
  }
  if (state.selected.has('token-meter')) {
    parts.push(el('span', {}, [
      el('span', { className: 'c-blue', textContent: '↑1.4k ' }),
      el('span', { className: 'c-green', textContent: '↓380 ' }),
      el('span', { className: 'c-amber', textContent: 'c6.2k ' }),
      el('span', { className: 'c-dim', textContent: 'Σ18.4k/4.2k' })
    ]))
  }
  if (state.selected.has('after')) {
    parts.push(el('span', { className: 'c-green', textContent: 'after ▶ +2' }))
  }
  if (state.selected.has('time-machine')) {
    parts.push(el('span', { className: 'c-violet', textContent: '⏱ 4' }))
  }
  if (state.selected.has('narrator')) {
    parts.push(el('span', { className: 'c-blue', textContent: '🔊 narrator' }))
  }
  if (state.selected.has('context-meter')) {
    parts.push(el('span', {}, [
      el('span', { className: 'c-dim', textContent: 'ctx ' }),
      el('span', { className: 'c-yellow', textContent: '██████░░░░ 62% · /compact' })
    ]))
  }

  const nodes = []
  if (!state.statusline) {
    nodes.push(el('span', { className: 'c-dim', textContent: 'statusLine disabled' }))
  } else if (parts.length === 0) {
    nodes.push(el('span', { className: 'c-dim', textContent: 'Select a meter plugin to preview' }))
  } else {
    parts.forEach((p, idx) => {
      if (idx > 0) nodes.push(el('span', { className: 'sl-sep', textContent: '·' }))
      nodes.push(p)
    })
  }
  container.replaceChildren(...nodes)
}

function renderInstaller () {
  const picked = CATALOG.map(p => p.name).filter(n => state.selected.has(n))
  $('#picks-count').textContent = `${picked.length}/${CATALOG.length}`
  $('#picks-all').textContent = picked.length === CATALOG.length ? 'Clear' : 'Select all'

  const cta = $('#copy-cta')
  const note = $('#cta-note')
  const preview = $('#copy-preview')

  cta.disabled = picked.length === 0
  const ctaLabel = state.mode === 'prompt' ? 'Copy install prompt' : 'Copy terminal command'
  cancelFlash(cta, ctaLabel)
  if (state.mode === 'prompt') {
    note.replaceChildren('Paste into ', el('code', { textContent: 'agy' }), ' to install.')
    preview.textContent = picked.length ? buildInstallPrompt(picked) : 'Select at least one plugin.'
  } else {
    note.textContent = 'Run directly in your shell.'
    preview.textContent = picked.length ? buildTerminalCommand(picked) : 'Select at least one plugin.'
  }

  renderLiveStatusLine()
}

// ── Interactive demos for each of the 11 plugins ──────────────────────────
function buildDemo (name) {
  const demo = el('div', { className: 'demo', role: 'group', 'aria-label': `${name} interactive demo` })

  if (name === 'context-meter') {
    const stages = [
      { label: '28%', bar: 'ctx ███░░░░░░░ 28%', cls: 'cmd', note: 'Plenty of room — stays calm cyan on the right.' },
      { label: '62%', bar: 'ctx ██████░░░░ 62% · /compact', cls: 'warn', note: 'Crosses warnAt (50%) — nudges /compact.' },
      { label: '84%', bar: 'ctx ████████░░ 84% · /new', cls: 'err', note: 'Crosses dangerAt (75%) — warns /new.' }
    ]
    let idx = 1
    const line = el('p', { className: 'line' })
    const barSpan = el('span', { className: stages[idx].cls, textContent: stages[idx].bar })
    const noteLine = el('p', { className: 'line dim', textContent: stages[idx].note })
    line.append(barSpan)
    const controls = el('div', { className: 'demo-controls' })
    const btns = stages.map((st, i) => {
      const b = el('button', { type: 'button', className: 'mini-btn', textContent: st.label, 'aria-pressed': String(i === idx) })
      b.addEventListener('click', () => {
        idx = i
        barSpan.className = st.cls
        barSpan.textContent = st.bar
        noteLine.textContent = st.note
        btns.forEach((x, j) => x.setAttribute('aria-pressed', String(j === i)))
      })
      return b
    })
    controls.append(el('span', { className: 'dim', textContent: 'Fill level:' }), ...btns)
    demo.append(line, noteLine, controls)
    return demo
  }

  if (name === 'token-meter') {
    let inlineOn = false
    const sl = el('p', { className: 'line' }, [
      el('span', { className: 'cmd', textContent: '↑1.4k ' }),
      el('span', { className: 'ok', textContent: '↓380 ' }),
      el('span', { className: 'warn', textContent: 'c6.2k ' }),
      el('span', { className: 'dim', textContent: 'Σ18.4k/4.2k' })
    ])
    const card = el('div', { className: 'demo-card', hidden: true }, [
      el('span', { textContent: '↑ 1.4k · ↓ 380 · cache 6.2k · session 18.4k/4.2k ' }),
      el('span', { className: 'dim', textContent: '(user_markdown · 0 model tokens)' })
    ])
    const btn = el('button', { type: 'button', className: 'mini-btn', textContent: '/tokens inline off', 'aria-pressed': 'false' })
    btn.addEventListener('click', () => {
      inlineOn = !inlineOn
      btn.setAttribute('aria-pressed', String(inlineOn))
      btn.textContent = `/tokens inline ${inlineOn ? 'on' : 'off'}`
      card.hidden = !inlineOn
    })
    demo.append(sl, card, el('div', { className: 'demo-controls' }, [btn]))
    return demo
  }

  if (name === 'sub-meter') {
    const views = {
      auto: [
        el('span', { className: 'dim', textContent: 'quota ' }),
        el('span', { className: 'ok', textContent: '7d ██████░░ 78% (2d3h)' }),
        el('span', { className: 'dim', textContent: ' · ' }),
        el('span', { className: 'warn', textContent: '5h ███░░░░░ 42% (2h37m)' })
      ],
      lowest: [
        el('span', { className: 'dim', textContent: 'quota ' }),
        el('span', { className: 'err', textContent: '5h ██░░░░░░ 19% (41m)' })
      ],
      all: [
        el('span', { className: 'dim', textContent: 'quota ' }),
        el('span', { className: 'warn', textContent: 'gemini-5h 42%' }),
        el('span', { className: 'dim', textContent: ' · ' }),
        el('span', { className: 'ok', textContent: 'gemini-weekly 78%' })
      ]
    }
    const bar = el('p', { className: 'line' })
    const paint = mode => bar.replaceChildren(...views[mode].map(n => n.cloneNode(true)))
    paint('auto')
    const controls = el('div', { className: 'demo-controls' })
    const btns = Object.keys(views).map(mode => {
      const b = el('button', { type: 'button', className: 'mini-btn', textContent: `mode ${mode}`, 'aria-pressed': String(mode === 'auto') })
      b.addEventListener('click', () => {
        paint(mode)
        btns.forEach(x => x.setAttribute('aria-pressed', String(x === b)))
      })
      return b
    })
    controls.append(el('span', { className: 'dim', textContent: '/quota-bar:' }), ...btns)
    demo.append(bar, controls)
    return demo
  }

  if (name === 'time-machine') {
    const states = [
      { id: 3, label: 'add rate limiting middleware', files: '~ api/routes.mjs  + api/limit.mjs', age: '2m' },
      { id: 2, label: 'add users migration', files: '+ db/0007_users.sql', age: '7m' },
      { id: 1, label: 'baseline', files: 'no files changed', age: '14m' }
    ]
    let cursor = 3
    let prev = null
    const listBox = el('div', {}, [
      el('p', { className: 'line' }, [el('span', { className: 'prompt', textContent: '❯ ' }), el('span', { className: 'cmd', textContent: '/timeline' })])
    ])
    const status = el('p', { className: 'line dim' })
    const undoBtn = el('button', { type: 'button', className: 'mini-btn', textContent: '/timeline undo', disabled: true })

    const rowButtons = states.map(s => {
      const rowBtn = el('button', { type: 'button', className: 'mini-btn' })
      rowBtn.addEventListener('click', () => {
        if (cursor !== s.id) { prev = cursor; cursor = s.id; drawTm() }
      })
      listBox.appendChild(el('p', { className: 'line' }, [rowBtn, ' ', el('span', { className: 'dim', textContent: s.files })]))
      return { state: s, btn: rowBtn }
    })

    function drawTm () {
      for (const { state: s, btn } of rowButtons) {
        const isCur = s.id === cursor
        btn.textContent = `${isCur ? '◉' : '○'} #${s.id}  ${s.label} (${s.age})`
        btn.setAttribute('aria-pressed', String(isCur))
      }
      undoBtn.disabled = prev === null
      status.textContent = prev ? `Restored to #${cursor} (HEAD & staging untouched). Click undo to return to #${prev}.` : 'Click any snapshot to rewind working tree safely.'
    }

    undoBtn.addEventListener('click', () => {
      if (prev) { const target = prev; prev = cursor; cursor = target; drawTm() }
    })
    drawTm()
    demo.append(listBox, status, el('div', { className: 'demo-controls' }, [undoBtn]))
    return demo
  }

  if (name === 'after') {
    const samples = ['update README examples', 'add edge-case test', 'check bundle size']
    let nextSample = 0
    let paused = false
    let active = null
    const queue = [{ id: 1, text: 'run full test suite' }, { id: 2, text: 'audit git diff' }]
    let nextId = 3
    const box = el('div')

    function drawQ () {
      const lines = [
        el('p', { className: 'line' }, [
          el('span', { className: 'cmd', textContent: paused ? '⏸ After Queue (paused)' : active ? `▶ Running #${active.id}: ${active.text}` : '📋 After Queue' }),
          ' ',
          el('span', { className: 'dim', textContent: `(${queue.length} pending)` })
        ])
      ]
      if (queue.length === 0) {
        lines.push(el('p', { className: 'line dim', textContent: 'Queue empty — click "+ /after" to enqueue a task.' }))
      } else {
        for (const t of queue) {
          lines.push(el('p', { className: 'line' }, [el('span', { className: 'violet', textContent: `#${t.id} ` }), t.text]))
        }
      }
      box.replaceChildren(...lines)
    }

    const addBtn = el('button', { type: 'button', className: 'mini-btn', textContent: '+ /after task' })
    addBtn.addEventListener('click', () => {
      queue.push({ id: nextId++, text: samples[nextSample++ % samples.length] })
      drawQ()
    })
    const runBtn = el('button', { type: 'button', className: 'mini-btn', textContent: 'Stop → drain next' })
    runBtn.addEventListener('click', () => {
      if (!paused && queue.length > 0) active = queue.shift()
      else active = null
      drawQ()
    })
    const pauseBtn = el('button', { type: 'button', className: 'mini-btn', textContent: 'pause', 'aria-pressed': 'false' })
    pauseBtn.addEventListener('click', () => {
      paused = !paused
      pauseBtn.textContent = paused ? 'resume' : 'pause'
      pauseBtn.setAttribute('aria-pressed', String(paused))
      drawQ()
    })
    drawQ()
    demo.append(box, el('div', { className: 'demo-controls' }, [addBtn, runBtn, pauseBtn]))
    return demo
  }

  if (name === 'narrator') {
    const sampleSpeech = 'Added the dark mode toggle and verified all tests pass.'
    const caption = el('p', { className: 'line dim', textContent: 'Narrator starts off by default. Click "try this!" to hear a sample.' })
    const btn = el('button', { type: 'button', className: 'mini-btn', textContent: '🔊 try this!', 'aria-pressed': 'false' })
    let fallbackTimer = null
    let speakToken = 0
    btn.addEventListener('click', () => {
      const speaking = btn.getAttribute('aria-pressed') === 'true'
      const token = ++speakToken
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null }
      if (speaking) {
        try { window.speechSynthesis?.cancel() } catch {}
        btn.setAttribute('aria-pressed', 'false')
        btn.textContent = '🔊 try this!'
        caption.textContent = 'Stopped narration.'
        return
      }
      btn.setAttribute('aria-pressed', 'true')
      btn.textContent = '⏹ narrating...'
      caption.textContent = `“${sampleSpeech}”`
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel()
          const u = new SpeechSynthesisUtterance(sampleSpeech)
          u.onend = u.onerror = () => {
            if (speakToken !== token) return
            btn.setAttribute('aria-pressed', 'false')
            btn.textContent = '🔊 try this!'
          }
          window.speechSynthesis.speak(u)
          return
        } catch {}
      }
      fallbackTimer = setTimeout(() => {
        if (speakToken !== token) return
        fallbackTimer = null
        btn.setAttribute('aria-pressed', 'false')
        btn.textContent = '🔊 try this!'
      }, 2200)
    })
    demo.append(
      el('p', { className: 'line' }, [el('span', { className: 'prompt', textContent: '❯ ' }), 'add dark mode toggle to settings']),
      el('p', { className: 'line ok', textContent: '⏺ Updated settings/page.mjs and ran 41 tests.' }),
      caption,
      el('div', { className: 'demo-controls' }, [btn])
    )
    return demo
  }

  if (name === 'commit') {
    const outputs = {
      push: ['feat(auth): validate refresh token expiry', 'test(auth): cover expired token rejection', 'Pushed → origin/main'],
      only: ['feat(auth): validate refresh token expiry', 'test(auth): cover expired token rejection', '(local commit only — not pushed)'],
      branch: ['Switched to new branch feat/refresh-expiry', 'feat(auth): validate refresh token expiry', 'Pushed → origin/feat/refresh-expiry']
    }
    const outBox = el('div', { className: 'demo-card' })
    function show (k) {
      outBox.replaceChildren(...outputs[k].map(l => el('p', { className: 'line', textContent: l })))
    }
    const controls = el('div', { className: 'demo-controls' })
    const opts = [['push', 'Commit + push'], ['only', 'Commit only'], ['branch', 'New branch']]
    const btns = opts.map(([k, label]) => {
      const b = el('button', { type: 'button', className: 'mini-btn', textContent: label, 'aria-pressed': String(k === 'push') })
      b.addEventListener('click', () => {
        show(k)
        btns.forEach(x => x.setAttribute('aria-pressed', String(x === b)))
      })
      return b
    })
    show('push')
    controls.append(...btns)
    demo.append(
      el('p', { className: 'line' }, [el('span', { className: 'prompt', textContent: '❯ ' }), el('span', { className: 'cmd', textContent: '/commit' })]),
      outBox,
      controls
    )
    return demo
  }

  if (name === 'use-flash') {
    let prefixed = true
    const inputLine = el('p', { className: 'line' })
    const badge = el('div', { className: 'demo-card' })
    function renderFlash () {
      inputLine.replaceChildren(
        el('span', { className: 'prompt', textContent: '❯ ' }),
        el('span', { className: prefixed ? 'warn' : '', textContent: prefixed ? '_summarize git log -5' : '__init__.py has a syntax error' })
      )
      badge.textContent = prefixed
        ? '⚡ Flash turn — delegating to flash-worker (flash_lite) without switching session model'
        : 'Ignored: double underscore (__) passes straight to your primary model.'
    }
    const btn = el('button', { type: 'button', className: 'mini-btn', textContent: 'Toggle _ vs __', 'aria-pressed': 'true' })
    btn.addEventListener('click', () => {
      prefixed = !prefixed
      btn.setAttribute('aria-pressed', String(prefixed))
      renderFlash()
    })
    renderFlash()
    demo.append(inputLine, badge, el('div', { className: 'demo-controls' }, [btn]))
    return demo
  }

  if (name === 'think-hard') {
    let prefixed = true
    const inputLine = el('p', { className: 'line' })
    const badge = el('div', { className: 'demo-card' })
    function renderThink () {
      inputLine.replaceChildren(
        el('span', { className: 'prompt', textContent: '❯ ' }),
        el('span', { className: prefixed ? 'violet' : '', textContent: prefixed ? '+redesign token refresh locking' : '++counter fails in loop' })
      )
      badge.textContent = prefixed
        ? '🧠 Think Hard active — invariants, 2+ alternatives, edge-case audit (tip: /effort max)'
        : 'Ignored: double plus (++) passes straight through untouched.'
    }
    const btn = el('button', { type: 'button', className: 'mini-btn', textContent: 'Toggle + vs ++', 'aria-pressed': 'true' })
    btn.addEventListener('click', () => {
      prefixed = !prefixed
      btn.setAttribute('aria-pressed', String(prefixed))
      renderThink()
    })
    renderThink()
    demo.append(inputLine, badge, el('div', { className: 'demo-controls' }, [btn]))
    return demo
  }

  if (name === 'quick-peek') {
    const snippets = {
      'lib/statusline.mjs': '1 | #!/usr/bin/env node\n2 | // Composable statusLine engine (quota left · ctx right)\n3 | export function renderStatusLine (payload, options = {}) {',
      'bin/better-agy.mjs': '1 | #!/usr/bin/env node\n2 | // CLI manager & atomic 0600 settings.json merger\n3 | export function installStatusLine (options = {}) {'
    }
    const card = el('pre', { className: 'preview-box', textContent: snippets['lib/statusline.mjs'] })
    const keys = Object.keys(snippets)
    const chips = keys.map((file, i) => {
      const c = el('button', { type: 'button', className: 'demo-chip', textContent: file, 'aria-pressed': String(i === 0) })
      const show = () => {
        card.textContent = snippets[file]
        chips.forEach(x => x.setAttribute('aria-pressed', String(x === c)))
      }
      c.addEventListener('click', show)
      c.addEventListener('focus', show)
      return c
    })
    demo.append(
      el('p', { className: 'line' }, ['👁 Quick Peek: ', chips[0], ' · ', chips[1]]),
      card
    )
    return demo
  }

  if (name === 'image-preview') {
    const previewBox = el('div', { className: 'img-preview-box', hidden: true })
    const thumb = makePluginIcon('image-preview')
    thumb.classList.add('img-thumb-demo')
    previewBox.append(thumb, el('div', {}, [
      el('p', { className: 'line', textContent: 'logo.svg · SVG · 128×128 (1:1)' }),
      el('p', { className: 'line dim', textContent: 'Zero base64 escapes dumped into agent context.' })
    ]))
    const chip = el('button', { type: 'button', className: 'demo-chip', textContent: '🖼 assets/logo.svg', 'aria-expanded': 'false' })
    chip.addEventListener('click', () => {
      const open = previewBox.hidden
      previewBox.hidden = !open
      chip.setAttribute('aria-expanded', String(open))
    })
    demo.append(
      el('p', { className: 'line' }, [el('span', { className: 'prompt', textContent: '❯ ' }), el('span', { className: 'cmd', textContent: '/preview assets/logo.svg' })]),
      el('p', { className: 'line' }, [chip, ' ', el('span', { className: 'dim', textContent: '· SVG metadata · --open: PNG/JPEG/GIF/WebP' })]),
      previewBox
    )
    return demo
  }

  demo.append(el('p', { className: 'line dim', textContent: `Open Docs or Source to explore ${name}.` }))
  return demo
}

// ── Build picks & plugin cards ────────────────────────────────────────────
function renderCatalog () {
  const picksList = $('#picks-list')
  const pluginsList = $('#plugins-list')

  for (const plugin of CATALOG) {
    // 1. Picker pill
    const pickBtn = el('button', {
      type: 'button',
      className: 'pick',
      'data-plugin': plugin.name,
      'aria-pressed': 'true',
      textContent: plugin.displayName
    })
    pickBtn.addEventListener('click', () => {
      if (state.selected.has(plugin.name)) state.selected.delete(plugin.name)
      else state.selected.add(plugin.name)
      pickBtn.setAttribute('aria-pressed', String(state.selected.has(plugin.name)))
      renderInstaller()
    })
    picksList.appendChild(el('li', {}, [pickBtn]))

    // 2. Plugin showcase card
    const sourceBtn = el('button', { type: 'button', className: 'action-btn', 'aria-label': `View ${plugin.displayName} source` }, [makeUseIcon('i-source'), el('span', { textContent: 'source' })])
    sourceBtn.addEventListener('click', () => openReader(plugin.name, 'source'))

    const docsBtn = el('button', { type: 'button', className: 'action-btn', 'aria-label': `Read ${plugin.displayName} docs` }, [makeUseIcon('i-docs'), el('span', { textContent: 'docs' })])
    docsBtn.addEventListener('click', () => openReader(plugin.name, 'docs'))

    const instBtn = el('button', { type: 'button', className: 'action-btn', 'aria-label': `Copy ${plugin.displayName} install command` }, [makeUseIcon('i-install'), el('span', { textContent: 'install' })])
    instBtn.addEventListener('click', () => {
      const needsSl = ['context-meter', 'token-meter', 'sub-meter'].includes(plugin.name)
      const opts = { statusline: state.statusline || needsSl, title: state.title }
      const text = state.mode === 'prompt'
        ? buildInstallPrompt([plugin.name], opts)
        : buildTerminalCommand([plugin.name], opts)
      flashButton(instBtn.lastChild, text, 'copied ✓', () => 'install')
    })

    const parityLabel = plugin.parity === 'full' ? 'full' : 'adapted'
    const card = el('li', { className: 'plugin', id: `plugin-${plugin.name}` }, [
      el('div', { className: 'plugin-head' }, [
        makePluginIcon(plugin.name),
        el('h3', { textContent: plugin.displayName }),
        el('span', { className: `parity-tag ${plugin.parity}`, textContent: parityLabel }),
        el('ul', { className: 'plugin-actions' }, [
          el('li', {}, [sourceBtn]),
          el('li', {}, [docsBtn]),
          el('li', {}, [instBtn])
        ])
      ]),
      el('p', { className: 'plugin-desc', textContent: plugin.description }),
      buildDemo(plugin.name)
    ])
    pluginsList.appendChild(card)
  }
}

// ── Native <dialog> Docs & Source Reader with modern-web-guidance fallbacks ──
const reader = $('#reader')
const readerTitle = $('#reader-title')
const readerPath = $('#reader-path')
const readerFiles = $('#reader-files')
const readerBody = $('#reader-body')
const readerCopy = $('#reader-copy')
const readerExternal = $('#reader-external')
const readerTabs = $$('.reader-tab', reader)
let currentReader = null

// Probe true discrete display transition support (handles Firefox bug 1882408).
let supportsDisplayTransition
function canTransitionDisplay () {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) return false
  const probe = document.createElement('div')
  probe.className = 'display-probe'
  document.body.appendChild(probe)
  getComputedStyle(probe).display
  probe.classList.add('display-probe-hidden')
  supportsDisplayTransition = getComputedStyle(probe).display === 'block'
  probe.remove()
  return supportsDisplayTransition
}

function supportsTopLayerExit () {
  return Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay()
}

async function closeReader () {
  if (!reader.open) return
  if (!supportsTopLayerExit()) {
    reader.setAttribute('data-closing', '')
    const anims = reader.getAnimations({ subtree: true })
    if (anims.length > 0) {
      await Promise.race([
        Promise.allSettled(anims.map(a => a.finished)),
        new Promise(r => setTimeout(r, 400))
      ])
    }
    if (!reader.hasAttribute('data-closing')) return
    reader.removeAttribute('data-closing')
  }
  reader.close()
}

// Safe pure-DOM markdown renderer (never assigns untrusted strings to innerHTML).
function renderMarkdownSafe (md) {
  const wrap = el('div', { className: 'doc-block' })
  const lines = String(md || '').split('\n')
  let inFence = false
  let fenceBuf = []
  let listEl = null
  let listTag = ''

  const flushList = () => {
    if (listEl) { wrap.appendChild(listEl); listEl = null; listTag = '' }
  }

  const INLINE_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g
  const appendInline = (parent, text) => {
    let lastIdx = 0
    for (const m of text.matchAll(INLINE_RE)) {
      if (m.index > lastIdx) parent.appendChild(document.createTextNode(text.slice(lastIdx, m.index)))
      const tok = m[0]
      if (tok.startsWith('`') && tok.endsWith('`')) {
        parent.appendChild(el('code', { textContent: tok.slice(1, -1) }))
      } else if (tok.startsWith('**') && tok.endsWith('**')) {
        const strong = el('strong')
        appendInline(strong, tok.slice(2, -2))
        parent.appendChild(strong)
      } else {
        const link = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/)
        if (link) {
          parent.appendChild(el('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer', textContent: link[1] }))
        } else {
          parent.appendChild(document.createTextNode(tok))
        }
      }
      lastIdx = m.index + tok.length
    }
    if (lastIdx < text.length) parent.appendChild(document.createTextNode(text.slice(lastIdx)))
  }

  const splitTableRow = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim().startsWith('```')) {
      flushList()
      if (inFence) {
        wrap.appendChild(el('pre', { textContent: fenceBuf.join('\n') }))
        fenceBuf = []
        inFence = false
      } else {
        inFence = true
      }
      continue
    }
    if (inFence) { fenceBuf.push(line); continue }
    if (!line.trim()) { flushList(); continue }
    if (line.startsWith('### ')) { flushList(); wrap.appendChild(el('h3', { textContent: line.slice(4) })); continue }
    if (line.startsWith('## ')) { flushList(); wrap.appendChild(el('h2', { textContent: line.slice(3) })); continue }
    if (line.startsWith('# ')) { flushList(); wrap.appendChild(el('h2', { textContent: line.slice(2) })); continue }

    // Markdown table: header row followed by | --- | separator row.
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(lines[i + 1].trim())) {
      flushList()
      const table = el('table')
      const thead = el('thead')
      const headRow = el('tr')
      for (const cell of splitTableRow(line)) {
        const th = el('th')
        appendInline(th, cell)
        headRow.appendChild(th)
      }
      thead.appendChild(headRow)
      table.appendChild(thead)
      const tbody = el('tbody')
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const tr = el('tr')
        for (const cell of splitTableRow(lines[i])) {
          const td = el('td')
          appendInline(td, cell)
          tr.appendChild(td)
        }
        tbody.appendChild(tr)
        i++
      }
      i--
      table.appendChild(tbody)
      wrap.appendChild(el('div', { className: 'table-wrap' }, [table]))
      continue
    }

    if (/^>\s?/.test(line)) {
      flushList()
      const bq = el('blockquote')
      const quoteLines = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      i--
      const p = el('p')
      appendInline(p, quoteLines.join(' ').trim())
      bq.appendChild(p)
      wrap.appendChild(bq)
      continue
    }
    if (/^[-*]\s+/.test(line)) {
      if (listTag !== 'ul') { flushList(); listEl = el('ul'); listTag = 'ul' }
      const li = el('li')
      appendInline(li, line.replace(/^[-*]\s+/, ''))
      listEl.appendChild(li)
      continue
    }
    if (/^\d+\.\s+/.test(line)) {
      if (listTag !== 'ol') { flushList(); listEl = el('ol'); listTag = 'ol' }
      const li = el('li')
      appendInline(li, line.replace(/^\d+\.\s+/, ''))
      listEl.appendChild(li)
      continue
    }
    flushList()
    const p = el('p')
    appendInline(p, line)
    wrap.appendChild(p)
  }
  flushList()
  if (inFence && fenceBuf.length) wrap.appendChild(el('pre', { textContent: fenceBuf.join('\n') }))
  return wrap
}

let renderedFilesPlugin = ''

function paintReader () {
  if (!currentReader) return
  const plugin = CATALOG.find(p => p.name === currentReader.name)
  if (!plugin) return

  cancelFlash(readerCopy, 'Copy file')
  readerTitle.textContent = plugin.displayName
  readerTabs.forEach(t => {
    const active = t.dataset.tab === currentReader.tab
    t.setAttribute('aria-selected', String(active))
    t.tabIndex = active ? 0 : -1
  })
  readerBody.setAttribute('aria-labelledby', currentReader.tab === 'docs' ? 'reader-tab-docs' : 'reader-tab-source')

  if (currentReader.tab === 'docs') {
    readerFiles.hidden = true
    readerPath.textContent = `plugins/${plugin.name}/README.md`
    readerExternal.href = `${SITE_CONFIG.blobBase}/plugins/${plugin.name}/README.md`
    readerBody.replaceChildren(renderMarkdownSafe(plugin.readme))
    readerBody.scrollTop = 0
    currentReader.activeText = plugin.readme
  } else {
    const file = plugin.files.find(f => f.path === currentReader.file) || plugin.files[0]
    currentReader.file = file?.path || ''
    readerFiles.hidden = false
    // Rebuild file buttons only when switching plugins so keyboard focus stays on the selected file button.
    if (renderedFilesPlugin !== plugin.name) {
      renderedFilesPlugin = plugin.name
      readerFiles.replaceChildren(...plugin.files.map(f => {
        const btn = el('button', {
          type: 'button',
          className: 'mini-btn',
          'data-file': f.path,
          textContent: f.path,
          'aria-pressed': String(f.path === currentReader.file)
        })
        btn.addEventListener('click', () => {
          currentReader.file = f.path
          paintReader()
        })
        return el('li', {}, [btn])
      }))
    } else {
      $$('.mini-btn', readerFiles).forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.file === currentReader.file))
      })
    }
    readerPath.textContent = `plugins/${plugin.name}/${currentReader.file}`
    readerExternal.href = `${SITE_CONFIG.blobBase}/plugins/${plugin.name}/${currentReader.file}`
    readerBody.replaceChildren(el('pre', { textContent: file?.content || '' }))
    readerBody.scrollTop = 0
    currentReader.activeText = file?.content || ''
  }
}

function openReader (name, tab = 'docs', file = '') {
  currentReader = { name, tab, file, activeText: '' }
  // Cancel any in-flight fallback close animation even when reader is already open.
  reader.removeAttribute('data-closing')
  paintReader()
  if (!reader.open) {
    reader.showModal()
  }
  history.replaceState(null, '', `#${name}/${tab}`)
}

reader.addEventListener('cancel', e => {
  e.preventDefault()
  closeReader()
})

reader.addEventListener('close', () => {
  reader.returnValue = ''
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)
})

// Light-dismiss fallback for browsers without native <dialog closedby="any"> (e.g. Safari).
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, d) => {
    const r = d.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }
  let pressedOutside = false
  reader.addEventListener('pointerdown', e => { pressedOutside = outside(e, reader) })
  reader.addEventListener('pointerup', e => { if (pressedOutside && outside(e, reader)) closeReader() })
}

$('#reader-close').addEventListener('click', () => closeReader())
readerCopy.addEventListener('click', () => {
  if (currentReader?.activeText) flashButton(readerCopy, currentReader.activeText, 'Copied ✓', () => 'Copy file')
})
readerTabs.forEach((tab, idx) => {
  tab.addEventListener('click', () => {
    if (!currentReader) return
    currentReader.tab = tab.dataset.tab
    paintReader()
    history.replaceState(null, '', `#${currentReader.name}/${currentReader.tab}`)
  })
  tab.addEventListener('keydown', e => {
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % readerTabs.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx + readerTabs.length - 1) % readerTabs.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = readerTabs.length - 1
    if (nextIdx < 0) return
    e.preventDefault()
    const next = readerTabs[nextIdx]
    next.focus()
    next.click()
  })
})

// ── Installer event wiring ────────────────────────────────────────────────
$('#picks-all').addEventListener('click', () => {
  const selectAll = state.selected.size < CATALOG.length
  state.selected = selectAll ? new Set(CATALOG.map(p => p.name)) : new Set()
  $$('.pick').forEach(b => b.setAttribute('aria-pressed', String(selectAll)))
  renderInstaller()
})

$('#opt-statusline').addEventListener('click', e => {
  state.statusline = !state.statusline
  e.currentTarget.setAttribute('aria-pressed', String(state.statusline))
  renderInstaller()
})

$('#opt-title').addEventListener('click', e => {
  state.title = !state.title
  e.currentTarget.setAttribute('aria-pressed', String(state.title))
  renderInstaller()
})

const modeTabs = $$('.mode-tab')
const installPanel = $('#install-panel')
modeTabs.forEach((tab, idx) => {
  tab.addEventListener('click', () => {
    state.mode = tab.dataset.mode
    modeTabs.forEach(t => {
      const active = t === tab
      t.setAttribute('aria-selected', String(active))
      t.tabIndex = active ? 0 : -1
    })
    if (installPanel && tab.id) installPanel.setAttribute('aria-labelledby', tab.id)
    renderInstaller()
  })
  tab.addEventListener('keydown', e => {
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % modeTabs.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx + modeTabs.length - 1) % modeTabs.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = modeTabs.length - 1
    if (nextIdx < 0) return
    e.preventDefault()
    const next = modeTabs[nextIdx]
    next.focus()
    next.click()
  })
})

$('#copy-cta').addEventListener('click', e => {
  const picked = CATALOG.map(p => p.name).filter(n => state.selected.has(n))
  if (picked.length === 0) return
  const payload = state.mode === 'prompt' ? buildInstallPrompt(picked) : buildTerminalCommand(picked)
  flashButton(
    e.currentTarget,
    payload,
    'Copied ✓',
    () => (state.mode === 'prompt' ? 'Copy install prompt' : 'Copy terminal command')
  )
})

// ── Boot ──────────────────────────────────────────────────────────────────
initMascot()
renderCatalog()
renderInstaller()

function syncFromHash () {
  const hashMatch = /^#([\w-]+)\/(docs|source)$/.exec(location.hash)
  if (hashMatch && CATALOG.some(p => p.name === hashMatch[1])) {
    openReader(hashMatch[1], hashMatch[2])
  } else if (reader.open) {
    closeReader()
  }
}
syncFromHash()
window.addEventListener('hashchange', syncFromHash)
