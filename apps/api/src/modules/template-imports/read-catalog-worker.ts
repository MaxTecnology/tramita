import { parentPort, workerData } from 'node:worker_threads'
import type { ResultadoWorker } from '@/lib/isolated-worker'
import { UserFacingSheetError } from '@/modules/client-imports/xlsx-guard'
import { parseCatalogWorkbook } from './read-catalog-core'
import type { RawCatalog } from './template-imports.types'

// Runs in its own thread (see read-catalog.ts): an uploaded workbook is untrusted input
async function run(): Promise<ResultadoWorker<RawCatalog>> {
  try {
    return { ok: true, resultado: await parseCatalogWorkbook(workerData as Uint8Array) }
  } catch (err) {
    if (err instanceof UserFacingSheetError) return { ok: false, erro: JSON.stringify({ userFacing: true, message: err.message }) }
    return { ok: false, erro: err instanceof Error ? err.name : 'unknown' }
  }
}

void run().then((result) => parentPort?.postMessage(result))
