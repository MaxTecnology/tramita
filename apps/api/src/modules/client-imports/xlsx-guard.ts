import { inflateRawSync } from 'node:zlib'

// Limits of an uploaded spreadsheet, checked before exceljs ever sees it. Sizes are measured by
// really inflating each entry: the sizes the zip declares are written by whoever built the file.
export const ZIP_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
export const ZIP_MAX_SHEET_BYTES = 20 * 1024 * 1024
export const ZIP_MAX_ENTRIES = 200
export const ZIP_MAX_RATIO = 100
// Small XML parts of a legit workbook compress very well; the ratio only matters on big entries
export const ZIP_RATIO_MIN_BYTES = 1024 * 1024

const TOO_BIG = 'A planilha é grande demais ou está corrompida. Envie o modelo do Tramita com até 2.000 linhas.'
const MACROS = 'A planilha tem macros ou vínculos externos. Salve como .xlsx comum (sem macros) e envie de novo.'

// A problem the person can fix with the file: its message is shown as is (the isolated reader tells it
// apart from a crash, which gets a generic message)
export class UserFacingSheetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserFacingSheetError'
  }
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const ZIP64_MARK = 0xffffffff
const MAX_COMMENT = 0xffff

const WORKSHEET = /^xl\/worksheets\/[^/]+\.xml$/i
const FORBIDDEN = [/^xl\/vbaProject\.bin$/i, /^xl\/externalLinks\//i, /^xl\/connections\.xml$/i]

interface Entry { name: string; method: number; flags: number; compressedSize: number; size: number; localOffset: number }

function tooBig(): never {
  throw new UserFacingSheetError(TOO_BIG)
}

function findEocd(buffer: Buffer): number {
  const stop = Math.max(0, buffer.length - 22 - MAX_COMMENT)
  for (let i = buffer.length - 22; i >= stop; i--) {
    if (buffer.readUInt32LE(i) === EOCD) return i
  }
  return tooBig()
}

function readEntries(buffer: Buffer): Entry[] {
  if (buffer.length < 22) tooBig()
  const eocd = findEocd(buffer)
  const count = buffer.readUInt16LE(eocd + 10)
  const cdOffset = buffer.readUInt32LE(eocd + 16)
  if (count > ZIP_MAX_ENTRIES) tooBig()
  if (cdOffset === ZIP64_MARK || cdOffset >= buffer.length) tooBig()

  const entries: Entry[] = []
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== CENTRAL) tooBig()
    const nameLength = buffer.readUInt16LE(p + 28)
    const extraLength = buffer.readUInt16LE(p + 30)
    const commentLength = buffer.readUInt16LE(p + 32)
    const entry: Entry = {
      flags: buffer.readUInt16LE(p + 8),
      method: buffer.readUInt16LE(p + 10),
      compressedSize: buffer.readUInt32LE(p + 20),
      size: buffer.readUInt32LE(p + 24),
      localOffset: buffer.readUInt32LE(p + 42),
      name: buffer.toString('utf8', p + 46, p + 46 + nameLength),
    }
    if ([entry.compressedSize, entry.size, entry.localOffset].includes(ZIP64_MARK)) tooBig()
    entries.push(entry)
    p += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function entryData(buffer: Buffer, entry: Entry): Buffer {
  const at = entry.localOffset
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== LOCAL) tooBig()
  const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28)
  const end = start + entry.compressedSize
  if (end > buffer.length) tooBig()
  return buffer.subarray(start, end)
}

// Inflates at most `limit` bytes: a part that grows beyond what it declared is refused before
// taking more memory than that
function inflatedSize(data: Buffer, method: number, limit: number): number {
  if (method === 0) return data.length
  if (method !== 8) tooBig()
  try {
    return inflateRawSync(data, { maxOutputLength: limit + 1 }).length
  } catch {
    return tooBig()
  }
}

// `tooBigMessage` lets each import name its own size limit in the refusal
export function inspectXlsxZip(buffer: Buffer, tooBigMessage = TOO_BIG): void {
  try {
    inspectEntries(buffer)
  } catch (err) {
    if (err instanceof UserFacingSheetError && err.message === TOO_BIG) throw new UserFacingSheetError(tooBigMessage)
    throw err
  }
}

function inspectEntries(buffer: Buffer): void {
  const entries = readEntries(buffer)
  if (entries.some((e) => FORBIDDEN.some((re) => re.test(e.name)))) throw new UserFacingSheetError(MACROS)

  const declared = entries.reduce((sum, e) => sum + e.size, 0)
  if (declared > ZIP_MAX_UNCOMPRESSED_BYTES) tooBig()

  let total = 0
  for (const entry of entries) {
    if (entry.flags & 0x1) tooBig() // encrypted
    const isSheet = WORKSHEET.test(entry.name)
    if (isSheet && entry.size > ZIP_MAX_SHEET_BYTES) tooBig()
    if (entry.size > ZIP_RATIO_MIN_BYTES && entry.size > ZIP_MAX_RATIO * Math.max(entry.compressedSize, 1)) tooBig()

    const remaining = ZIP_MAX_UNCOMPRESSED_BYTES - total
    const real = inflatedSize(entryData(buffer, entry), entry.method, Math.min(entry.size, remaining))
    if (real !== entry.size) tooBig()
    total += real
  }
}
