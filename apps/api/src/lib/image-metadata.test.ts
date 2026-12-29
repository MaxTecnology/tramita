import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { withoutImageMetadata } from './image-metadata'

const SECRET = 'GPS -9.66,-35.73 iPhone de Ana'
const text = (s: string) => Buffer.from(s, 'latin1')

// Little endian on purpose: phones write both
function exif(orientation: number | null): Buffer {
  const head = Buffer.alloc(10)
  head.write('II', 0); head.writeUInt16LE(42, 2); head.writeUInt32LE(8, 4)
  const entries = [[0x010f, 2, 4, 0x41414141], ...(orientation ? [[0x0112, 3, 1, orientation]] : [])]
  head.writeUInt16LE(entries.length, 8)
  const rows = entries.map(([tag, type, count, value]) => {
    const row = Buffer.alloc(12)
    row.writeUInt16LE(tag, 0); row.writeUInt16LE(type, 2); row.writeUInt32LE(count, 4); row.writeUInt32LE(value, 8)
    return row
  })
  return Buffer.concat([head, ...rows, Buffer.alloc(4), text(SECRET)])
}
const segment = (marker: number, body: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([head, body])
}
const SOI = Buffer.from([0xff, 0xd8])
const EOI = Buffer.from([0xff, 0xd9])
const JFIF = segment(0xe0, text('JFIF\0rest'))
const ICC = segment(0xe2, text('ICC_PROFILE\0colors'))
const ADOBE = segment(0xee, text('Adobe-color-transform'))
const TABLES = segment(0xdb, text('tables'))
// A stuffed FF, a restart marker and a second scan (progressive)
const SCANS = Buffer.concat([
  segment(0xda, text('scan')), Buffer.from([1, 0xff, 0, 2, 0xff, 0xd3, 3]), segment(0xc4, text('huffman')), segment(0xda, text('scan')), Buffer.from([4, 5]),
])
const jpeg = (...metadata: Buffer[]) => Buffer.concat([SOI, JFIF, ...metadata, ICC, ADOBE, TABLES, SCANS, EOI])

const chunk = (type: string, body: Buffer) => {
  const out = Buffer.alloc(body.length + 12)
  out.writeUInt32BE(body.length, 0); out.write(type, 4, 'latin1'); body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const riff = (...chunks: [string, Buffer][]) => {
  const body = Buffer.concat([text('WEBP'), ...chunks.map(([type, data]) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4)
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
  })])
  const head = Buffer.alloc(8)
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length, 4)
  return Buffer.concat([head, body])
}
const has = (b: Buffer, s: string) => b.includes(text(s))

describe('withoutImageMetadata', () => {
  it('JPEG: place, phone, preview and comments leave; the image and its colors stay byte by byte', () => {
    const dirty = jpeg(
      segment(0xe1, Buffer.concat([text('Exif\0\0'), exif(null)])), segment(0xe1, text(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)),
      segment(0xe2, text(`MPF\0${SECRET}`)), segment(0xed, text(SECRET)), segment(0xfe, text(SECRET)),
    )
    expect(withoutImageMetadata('image/jpeg', dirty)).toEqual(jpeg())
  })

  it('JPEG: a second photo or a video glued after the end leaves too', () => {
    const dirty = Buffer.concat([jpeg(), jpeg(segment(0xe1, Buffer.concat([text('Exif\0\0'), exif(6)]))), text(SECRET)])
    expect(withoutImageMetadata('image/jpeg', dirty)).toEqual(jpeg())
  })

  it('JPEG: a photo taken with the phone on its side is still shown the right way up', () => {
    const clean = withoutImageMetadata('image/jpeg', jpeg(segment(0xe1, Buffer.concat([text('Exif\0\0'), exif(6)]))))
    expect(has(clean, 'GPS')).toBe(false)
    const at = clean.indexOf(text('Exif\0\0')) + 6
    expect(clean.toString('latin1', at, at + 2)).toBe('MM')
    expect([clean.readUInt16BE(at + 8), clean.readUInt16BE(at + 10), clean.readUInt16BE(at + 18)]).toEqual([1, 0x0112, 6])
    // Clean already: the same again
    expect(withoutImageMetadata('image/jpeg', clean)).toEqual(clean)
  })

  it('PNG: texts, date and Exif leave; the rest stays', () => {
    const kept = [chunk('IHDR', text('header')), chunk('pHYs', text('density'))]
    const data = [chunk('IDAT', text('pixels')), chunk('IEND', Buffer.alloc(0))]
    const dirty = [chunk('tEXt', text(SECRET)), chunk('zTXt', text(SECRET)), chunk('iTXt', text(SECRET)), chunk('tIME', text('1234567')), chunk('eXIf', exif(1))]
    expect(withoutImageMetadata('image/png', Buffer.concat([PNG_START, ...kept, ...dirty, ...data, text(SECRET)]))).toEqual(Buffer.concat([PNG_START, ...kept, ...data]))
    const turned = withoutImageMetadata('image/png', Buffer.concat([PNG_START, ...kept, chunk('eXIf', exif(3)), ...data]))
    expect(has(turned, 'GPS')).toBe(false)
    expect(has(turned, 'eXIf')).toBe(true)
  })

  it('WebP: Exif and XMP leave, and the header no longer announces them', () => {
    const flags = (n: number) => Buffer.from([n, 0, 0, 0, 1, 0, 0, 1, 0, 0])
    const dirty = riff(['VP8X', flags(0x2c)], ['ICCP', text('colors')], ['VP8 ', text('pixel')], ['EXIF', exif(1)], ['XMP ', text(SECRET)])
    expect(withoutImageMetadata('image/webp', dirty)).toEqual(riff(['VP8X', flags(0x20)], ['ICCP', text('colors')], ['VP8 ', text('pixel')]))
    const turned = withoutImageMetadata('image/webp', riff(['VP8X', flags(0x08)], ['VP8 ', text('pixel')], ['EXIF', exif(8)]))
    expect(has(turned, 'GPS')).toBe(false)
    expect(turned[20]).toBe(0x08)
  })

  it('JPEG cut short on the way: the image that there is, without the place', () => {
    const cut = jpeg(segment(0xfe, text(SECRET))).subarray(0, -2)
    expect(withoutImageMetadata('image/jpeg', cut)).toEqual(jpeg().subarray(0, -2))
  })

  it('JPEG with loose bytes between the blocks, as readers accept: still cleaned', () => {
    const dirty = Buffer.concat([SOI, text('xx'), segment(0xe1, Buffer.concat([text('Exif\0\0'), exif(null)])), text('yy'), jpeg().subarray(2)])
    expect(withoutImageMetadata('image/jpeg', dirty)).toEqual(jpeg())
  })

  it('WebP whose size in the header is wrong is kept whole; one without the last filler byte is cleaned', () => {
    const wrong = riff(['VP8 ', text('pixels')], ['EXIF', exif(1)])
    wrong.writeUInt32LE(4, 4)
    expect(withoutImageMetadata('image/webp', wrong)).toBe(wrong)
    const short = riff(['VP8 ', text('pixels')], ['XMP ', text('odd')]).subarray(0, -1)
    short.writeUInt32LE(short.length - 8, 4)
    expect(withoutImageMetadata('image/webp', short)).toEqual(riff(['VP8 ', text('pixels')]))
  })

  // Any client can send one: following millions of blocks would stop the API for everyone
  it('a file forged with millions of tiny blocks is left as it came, without following them', () => {
    const MB20 = 20 * 1024 * 1024
    const forged = (head: Buffer, unit: Buffer) => Buffer.concat([head, Buffer.alloc(MB20 - head.length, unit)])
    const webp = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')
    webp.writeUInt32LE(MB20 - 8, 4)
    const files: [string, Buffer][] = [
      ['image/jpeg', forged(SOI, Buffer.from([0xff, 0xdb, 0, 2]))],
      ['image/jpeg', forged(SOI, segment(0xe1, text('Exif\0\0II')))],
      ['image/jpeg', forged(SOI, Buffer.from([0xff]))],
      ['image/png', forged(PNG_START, chunk('IDAT', Buffer.alloc(0)))],
      ['image/webp', forged(webp, Buffer.from('EXIF\x02\0\0\0II', 'latin1'))],
    ]
    for (const [type, file] of files) {
      const started = performance.now()
      expect(withoutImageMetadata(type, file) === file).toBe(true)
      expect(performance.now() - started).toBeLessThan(1000)
    }
  })

  it('what it does not understand is kept as it came: a document is never lost', () => {
    const good = jpeg(segment(0xe1, Buffer.concat([text('Exif\0\0'), exif(6)])))
    for (const cut of [good.subarray(0, 30), Buffer.concat([SOI, text('noise')])]) {
      expect(withoutImageMetadata('image/jpeg', cut)).toBe(cut)
    }
    const png = Buffer.concat([PNG_START, chunk('IHDR', text('header'))])
    expect(withoutImageMetadata('image/png', png)).toBe(png)
    const pdf = text(`%PDF-1.7 ${SECRET}`)
    expect(withoutImageMetadata('application/pdf', pdf)).toBe(pdf)
  })
})
