import { executarIsolado, tsWorkerOptions } from '@/lib/isolated-worker'
import { AppError } from '@/errors/AppError'
import { logger } from '@/lib/logger'
import type { RawSheet } from './client-imports.types'

const TIMEOUT_MS = 20_000
const READING_FAILED = 'A planilha não pôde ser lida. Confira se é o modelo do Tramita salvo como .xlsx.'
const BUSY = 'Muitas planilhas sendo lidas agora. Envie de novo em instantes.'

// Each read is a thread with its own memory: the per-office rate limit counts per hour, this bounds
// how many run at once in this API process, whatever the office
const MAX_CONCURRENT_READS = 2
let readsInFlight = 0

// Same as the PDF reader: tsx in dev/tests loads the .ts worker, the build runs the compiled .js
const RUNNING_AS_TS = import.meta.url.endsWith('.ts')
const WORKER_PATH = workerUrl(import.meta.url, 'read-sheet-worker')
const WORKER_OPTIONS = {
  ...(RUNNING_AS_TS ? tsWorkerOptions() : {}),
  // The parsed workbook lives on this heap; the zip guard bounds the Buffers before it
  resourceLimits: { maxOldGenerationSizeMb: 256 },
}

// Path of a sibling worker module, .ts under tsx and .js in the build (`base` is the caller's import.meta.url)
export function workerUrl(base: string, name: string): URL {
  return new URL(`./${name}${base.endsWith('.ts') ? '.ts' : '.js'}`, base)
}

function userFacingMessage(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && 'userFacing' in parsed && 'message' in parsed && typeof parsed.message === 'string') {
      return parsed.message
    }
  } catch {
    // not our marker: a crash, a timeout, an out-of-memory
  }
  return null
}

// Reads an uploaded workbook in an isolated thread, with time and memory limits: a hostile file kills
// that thread, never the API. The concurrency bound is shared by every spreadsheet import.
export async function readWorkbookIsolated<T>(
  workerPath: URL, buffer: Buffer, opts: { timeoutMs?: number; logEvent: string },
): Promise<T> {
  if (readsInFlight >= MAX_CONCURRENT_READS) throw new AppError(503, BUSY)
  readsInFlight++
  try {
    return await executarIsolado<T>(workerPath, new Uint8Array(buffer), opts.timeoutMs ?? TIMEOUT_MS, WORKER_OPTIONS)
  } catch (err) {
    const message = err instanceof Error ? userFacingMessage(err.message) : null
    if (message) throw new AppError(422, message)
    // Only the error kind: a parser message may quote the file's content
    logger.warn({ event: opts.logEvent, reason: err instanceof Error ? err.name : 'unknown' }, 'spreadsheet could not be read')
    throw new AppError(422, READING_FAILED)
  } finally {
    readsInFlight--
  }
}

// Reads the "Clientes" sheet of an uploaded workbook
export async function readImportSheet(buffer: Buffer, opts: { timeoutMs?: number } = {}): Promise<RawSheet> {
  return readWorkbookIsolated<RawSheet>(WORKER_PATH, buffer, { ...opts, logEvent: 'client_import_read_failed' })
}
