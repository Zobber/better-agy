/**
 * Zero-dependency binary image header inspector for PNG, JPEG, GIF, WebP, and SVG.
 */
import fs from 'node:fs'

function gcd (a, b) {
  return b === 0 ? a : gcd(b, a % b)
}

function formatRatio (w, h) {
  if (!w || !h) return 'unknown'
  const d = gcd(w, h)
  return `${Math.round(w / d)}:${Math.round(h / d)}`
}

function parseJpeg (buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let i = 2
  while (i + 1 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue }
    while (i < buf.length && buf[i] === 0xff) i++
    if (i >= buf.length) break
    const marker = buf[i++]
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 carry frame dimensions.
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (i + 7 > buf.length) break
      return { format: 'JPEG', height: buf.readUInt16BE(i + 3), width: buf.readUInt16BE(i + 5) }
    }
    // Stop at Start of Scan (0xDA) or End of Image (0xD9) to avoid false SOF matches in compressed data.
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    if (i + 2 > buf.length) break
    const len = buf.readUInt16BE(i)
    if (len < 2 || i + len > buf.length) break
    i += len
  }
  return { format: 'JPEG', width: null, height: null }
}

function parseWebp (buf) {
  if (buf.length < 25 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
    return { format: 'WebP', width, height }
  }
  if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    return { format: 'WebP', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const b0 = buf[21]; const b1 = buf[22]; const b2 = buf[23]; const b3 = buf[24]
    const width = 1 + (((b1 & 0x3f) << 8) | b0)
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
    return { format: 'WebP', width, height }
  }
  return { format: 'WebP', width: null, height: null }
}

function parseSvg (buf) {
  const head = buf.toString('utf8', 0, Math.min(buf.length, 4096)).replace(/^\uFEFF/, '')
  // Require actual XML/SVG root structure (optional XML prolog/comments/DOCTYPE then <svg>) to reject script polyglots.
  const stripped = head
    .replace(/^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*/i, '')
  const openTag = stripped.match(/^<svg(?:\s[^>]*|)\s*>/i)
  if (!openTag) return null
  const tag = openTag[0]
  const vb = tag.match(/viewBox=["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i)
  const wAttr = tag.match(/(?:^|\s)width=["']\s*([\d.]+)(?:px)?\s*["']/i)
  const hAttr = tag.match(/(?:^|\s)height=["']\s*([\d.]+)(?:px)?\s*["']/i)
  const width = Math.round(Number(wAttr?.[1] || vb?.[1] || 0)) || null
  const height = Math.round(Number(hAttr?.[1] || vb?.[2] || 0)) || null
  return { format: 'SVG', width, height }
}

/**
 * Inspect image format and pixel dimensions from file header bytes.
 * @param {string} filePath
 */
export function inspectImage (filePath) {
  const stat = fs.statSync(filePath)
  if (!stat.isFile()) {
    throw new Error(`Not a regular file: ${filePath}`)
  }
  const fd = fs.openSync(filePath, 'r')
  const readLen = Math.min(stat.size, 512 * 1024)
  const raw = Buffer.alloc(readLen)
  let bytesRead = 0
  try {
    bytesRead = readLen > 0 ? fs.readSync(fd, raw, 0, readLen, 0) : 0
  } finally {
    fs.closeSync(fd)
  }
  const buf = raw.subarray(0, bytesRead)

  let info = null
  if (
    buf.length >= 24 &&
    buf.readUInt32BE(0) === 0x89504e47 &&
    buf.readUInt32BE(4) === 0x0d0a1a0a &&
    buf.toString('ascii', 12, 16) === 'IHDR'
  ) {
    info = { format: 'PNG', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  } else if (buf.length >= 10 && (buf.toString('ascii', 0, 6) === 'GIF89a' || buf.toString('ascii', 0, 6) === 'GIF87a')) {
    info = { format: 'GIF', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  } else {
    info = parseJpeg(buf) || parseWebp(buf) || parseSvg(buf) || { format: 'UNKNOWN', width: null, height: null }
  }

  return {
    ...info,
    sizeBytes: stat.size,
    aspectRatio: formatRatio(info.width, info.height)
  }
}
