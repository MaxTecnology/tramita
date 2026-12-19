import { parentPort, workerData } from 'node:worker_threads'
import type { ResultadoWorker } from '@/lib/isolated-worker'
import type { RawSheet } from './client-imports.types'
import { parseWorkbook } from './read-sheet-core'
import { UserFacingSheetError } from './xlsx-guard'

// Runs in its own thread (see read-sheet.ts): an uploaded workbook is untrusted input
async function run(): Promise<ResultadoWorker<RawSheet>> {
  try {
    return { ok: true, resultado: await parseWorkbook(workerData as Uint8Array) }
  } catch (err) {
    if (err instanceof UserFacingSheetError) return { ok: false, erro: JSON.stringify({ userFacing: true, message: err.message }) }
    return { ok: false, erro: err instanceof Error ? err.name : 'unknown' }
  }
}

void run().then((result) => parentPort?.postMessage(result))
