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
    // Skip JPEG 0xFF fill bytes before the actual marker byte.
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
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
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
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8X') {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
    return { format: 'WebP', width, height }
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return { format: 'WebP', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const b0 = buf[21]; const b1 = buf[22]; const b2 = buf[23]; const b3 = buf[24]
    const width = 1 + (((b1 & 0x3f) << 8) | b0)
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
    return { format: 'WebP', width, height }
  }
  return { format: 'WebP', width: null, height: null }
}

function parseSvg (buf) {
  const head = buf.toString('utf8', 0, Math.min(buf.length, 4096))
  if (!/<svg[\s>]/i.test(head)) return null
  const vb = head.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i)
  const wAttr = head.match(/\bwidth=["']\s*([\d.]+)/i)
  const hAttr = head.match(/\bheight=["']\s*([\d.]+)/i)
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
  const fd = fs.openSync(filePath, 'r')
  // Read up to 512 KB so JPEGs with large EXIF/ICC profiles still reach their SOF marker.
  const buf = Buffer.alloc(Math.min(stat.size, 512 * 1024))
  try {
    fs.readSync(fd, buf, 0, buf.length, 0)
  } finally {
    fs.closeSync(fd)
  }

  let info = null
  // PNG signature + IHDR chunk
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR') {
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
