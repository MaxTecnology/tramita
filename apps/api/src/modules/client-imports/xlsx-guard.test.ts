import { deflateRawSync } from 'node:zlib'
import ExcelJS from 'exceljs'
import { inspectXlsxZip, UserFacingSheetError } from './xlsx-guard'

interface ZipEntry { name: string; data: Buffer; deflate?: boolean; declaredSize?: number }

// Minimal zip writer: local header + data, central directory, end of central directory (CRC is not
// checked by the guard, so it stays 0)
function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const body = e.deflate ? deflateRawSync(e.data) : e.data
    const size = e.declaredSize ?? e.data.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(e.deflate ? 8 : 0, 8)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, body)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(e.deflate ? 8 : 0, 10)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + body.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

const TOO_BIG = /grande demais ou está corrompida/
const MACROS = /macros ou vínculos externos/
const MB = 1024 * 1024

function expectRefused(buffer: Buffer, message: RegExp) {
  let caught: unknown
  try { inspectXlsxZip(buffer) } catch (err) { caught = err }
  expect(caught).toBeInstanceOf(UserFacingSheetError)
  expect((caught as Error).message).toMatch(message)
}

describe('inspectXlsxZip', () => {
  it('accepts the workbook exceljs writes', async () => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('Clientes').addRow(['Código', 'Nome'])
    const buffer = Buffer.from(await wb.xlsx.writeBuffer())
    expect(() => inspectXlsxZip(buffer)).not.toThrow()
  })

  it('refuses declared uncompressed total above 50 MB', () => {
    expectRefused(buildZip([{ name: 'xl/a.bin', data: Buffer.from('x'), declaredSize: 51 * MB }]), TOO_BIG)
  })

  it('refuses more than 200 entries', () => {
    const entries = Array.from({ length: 201 }, (_, i) => ({ name: `xl/e${i}.xml`, data: Buffer.from('<a/>') }))
    expectRefused(buildZip(entries), TOO_BIG)
  })

  it('refuses an entry above 1 MB whose ratio is above 100:1', () => {
    expectRefused(buildZip([{ name: 'xl/sharedStrings.xml', data: Buffer.alloc(2 * MB), deflate: true }]), TOO_BIG)
  })

  it('accepts a small entry with a high ratio (the template XML is repetitive)', () => {
    expect(() => inspectXlsxZip(buildZip([{ name: 'xl/styles.xml', data: Buffer.alloc(512 * 1024), deflate: true }]))).not.toThrow()
  })

  it('refuses a central directory that lies: declares 1 KB, inflates to 60 MB', () => {
    expectRefused(buildZip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.alloc(60 * MB), deflate: true, declaredSize: 1024 }]), TOO_BIG)
  })

  it('refuses a declared size that differs from the real one', () => {
    expectRefused(buildZip([{ name: 'xl/workbook.xml', data: Buffer.from('<workbook/>'), deflate: true, declaredSize: 5 }]), TOO_BIG)
  })

  it('refuses a worksheet XML above 20 MB even when the total is under 50 MB', () => {
    const rows = Buffer.from('<row/>'.repeat(Math.ceil((21 * MB) / 6)))
    expectRefused(buildZip([{ name: 'xl/worksheets/sheet1.xml', data: rows }]), TOO_BIG)
  })

  it.each(['xl/vbaProject.bin', 'xl/externalLinks/externalLink1.xml', 'xl/connections.xml'])(
    'refuses macros, external links and data connections (%s)',
    (name) => expectRefused(buildZip([{ name, data: Buffer.from('x') }]), MACROS),
  )

  it('refuses a buffer without end-of-central-directory', () => {
    expectRefused(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200, 7)]), TOO_BIG)
  })
})
