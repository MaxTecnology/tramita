import { crc32 } from 'node:zlib'
import { logger } from './logger'

// Photos carry where they were taken, the phone and its owner. These live in blocks apart from the image: they are
// taken out without decoding or compressing it again, so a photographed document loses nothing. Only the turn of the
// photo stays, or it would be shown on its side. A file that cannot be followed to the end is kept as it came: the
// office must never lose a document because of this.
const ORIENTATION = 0x0112
// A photo has tens of blocks, a large PNG a few thousand. Millions of tiny ones are a file forged to stop the API
const MAX_BLOCKS = 20_000
const EXIF = Buffer.from('Exif\0\0', 'latin1')
const startsWith = (b: Buffer, prefix: string) => b.toString('latin1', 0, prefix.length) === prefix

// 2 to 8: turned or mirrored. 1 is the normal one, the same as saying nothing
function turnOf(tiff: Buffer): number | null {
  const order = tiff.toString('latin1', 0, 2)
  if (order !== 'II' && order !== 'MM') return null
  const u16 = (at: number) => (order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  const first = order === 'II' ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
  for (let i = 0; i < u16(first); i++) {
    const entry = first + 2 + i * 12
    if (u16(entry) !== ORIENTATION) continue
    const turn = u16(entry + 8)
    return turn >= 2 && turn <= 8 ? turn : null
  }
  return null
}

// Exif with the turn alone; null when there is none (or it cannot be read)
function onlyTheTurn(exif: Buffer): Buffer | null {
  let turn: number | null
  try {
    turn = turnOf(startsWith(exif, 'Exif\0\0') ? exif.subarray(EXIF.length) : exif)
  } catch (err) {
    if (!(err instanceof RangeError)) throw err
    return null
  }
  if (turn === null) return null
  const tiff = Buffer.alloc(26)
  tiff.write('MM', 0, 'latin1')
  tiff.writeUInt16BE(42, 2)
  tiff.writeUInt32BE(8, 4)
  tiff.writeUInt16BE(1, 8) // one entry
  tiff.writeUInt16BE(ORIENTATION, 10)
  tiff.writeUInt16BE(3, 12) // short
  tiff.writeUInt32BE(1, 14)
  tiff.writeUInt16BE(turn, 18)
  return tiff
}

// Where the compressed data ends: the next marker that is not a stuffed FF, a restart or padding
function endOfScan(b: Buffer, from: number): number {
  for (let at = b.indexOf(0xff, from); at !== -1 && at + 1 < b.length; at = b.indexOf(0xff, at + 1)) {
    const next = b[at + 1]
    if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return at
  }
  return b.length
}

function cleanJpeg(b: Buffer): Buffer | null {
  const out = [b.subarray(0, 2)]
  let at = 2
  let scanned = false
  for (let blocks = 0; at < b.length; blocks++) {
    if (blocks > MAX_BLOCKS) return null
    // Loose bytes between the blocks: readers skip them
    if (b[at] !== 0xff) at = b.indexOf(0xff, at)
    if (at === -1) break
    const marker = b.readUInt8(at + 1)
    if (marker === 0xff) { at++; continue }
    if (marker === 0x00) { at += 2; continue }
    // What comes after the end is not this photo: a second one, a video, notes of the maker
    if (marker === 0xd9) return Buffer.concat([...out, b.subarray(at, at + 2)])
    const length = b.readUInt16BE(at + 2)
    const end = at + 2 + length
    if (length < 2 || end > b.length) return null
    const body = b.subarray(at + 4, end)
    if (marker === 0xda) {
      const next = endOfScan(b, end)
      out.push(b.subarray(at, next))
      at = next
      scanned = true
      continue
    }
    if (marker === 0xe1 && startsWith(body, 'Exif\0\0')) {
      const turn = onlyTheTurn(body)
      if (turn) {
        const head = Buffer.from([0xff, 0xe1, 0, 0])
        head.writeUInt16BE(2 + EXIF.length + turn.length, 2)
        out.push(head, EXIF, turn)
      }
    } else {
      const isApp = marker >= 0xe0 && marker <= 0xef
      // How to show the colors
      const forColors = marker === 0xee || (marker === 0xe0 && startsWith(body, 'JFIF\0')) || (marker === 0xe2 && startsWith(body, 'ICC_PROFILE\0'))
      if (isApp ? forColors : marker !== 0xfe) out.push(b.subarray(at, end))
    }
    at = end
  }
  // Cut short on the way: the image that there is
  return scanned ? Buffer.concat(out) : null
}

// caBX: where the image came from (C2PA)
const PNG_NOTES = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX'])

function cleanPng(b: Buffer): Buffer | null {
  const out = [b.subarray(0, 8)]
  for (let at = 8, blocks = 0; at < b.length; blocks++) {
    if (blocks > MAX_BLOCKS) return null
    const end = at + 12 + b.readUInt32BE(at)
    if (end > b.length) return null
    const type = b.toString('latin1', at + 4, at + 8)
    if (type === 'eXIf') {
      const turn = onlyTheTurn(b.subarray(at + 8, end - 4))
      if (turn) {
        const named = Buffer.concat([Buffer.from('eXIf', 'latin1'), turn])
        const size = Buffer.alloc(4)
        const check = Buffer.alloc(4)
        size.writeUInt32BE(turn.length)
        check.writeUInt32BE(crc32(named))
        out.push(size, named, check)
      }
    } else if (!PNG_NOTES.has(type)) out.push(b.subarray(at, end))
    if (type === 'IEND') return Buffer.concat(out)
    at = end
  }
  return null
}

const WEBP_IMAGE = new Set(['VP8 ', 'VP8L', 'ANMF'])
const WEBP_HAS_EXIF = 0x08
const WEBP_HAS_XMP = 0x04

function cleanWebp(b: Buffer): Buffer | null {
  const last = 8 + b.readUInt32LE(4)
  if (last > b.length) return null
  const chunks: Buffer[] = []
  let header: Buffer | null = null
  let turned = false
  let image = false
  for (let at = 12, blocks = 0; at < last; blocks++) {
    if (blocks > MAX_BLOCKS) return null
    const size = b.readUInt32LE(at + 4)
    if (at + 8 + size > last) return null
    // Some writers leave out the filler byte of the last one
    const end = Math.min(at + 8 + size + (size % 2), last)
    const type = b.toString('latin1', at, at + 4)
    image ||= WEBP_IMAGE.has(type)
    if (type === 'EXIF') {
      const turn = onlyTheTurn(b.subarray(at + 8, at + 8 + size))
      if (turn) {
        const head = Buffer.from('EXIF\0\0\0\0', 'latin1')
        head.writeUInt32LE(turn.length, 4)
        chunks.push(head, turn)
        turned = true
      }
    } else if (type === 'VP8X') {
      header = Buffer.from(b.subarray(at, end))
      chunks.push(header)
    } else if (type !== 'XMP ' && type !== 'C2PA') chunks.push(b.subarray(at, end))
    at = end
  }
  // The size in the header is wrong: the image is somewhere after it
  if (!image) return null
  if (header) header[8] = (header.readUInt8(8) & ~(WEBP_HAS_EXIF | WEBP_HAS_XMP)) | (turned ? WEBP_HAS_EXIF : 0)
  const start = Buffer.from(b.subarray(0, 12))
  start.writeUInt32LE(4 + chunks.reduce((sum, c) => sum + c.length, 0), 4)
  return Buffer.concat([start, ...chunks])
}

const CLEANERS: Record<string, (b: Buffer) => Buffer | null> = { 'image/jpeg': cleanJpeg, 'image/png': cleanPng, 'image/webp': cleanWebp }

function clean(mimeType: string, buffer: Buffer): Buffer | null {
  try {
    return CLEANERS[mimeType](buffer)
  } catch (err) {
    if (err instanceof RangeError) return null // read past the end: cut short or not what it says
    throw err
  }
}

export function withoutImageMetadata(mimeType: string, buffer: Buffer): Buffer {
  if (!(mimeType in CLEANERS)) return buffer
  const cleaned = clean(mimeType, buffer)
  if (!cleaned) logger.warn({ mimeType, size: buffer.length }, 'image kept with its metadata: not readable')
  return cleaned ?? buffer
}
