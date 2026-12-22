import { readWorkbookIsolated, workerUrl } from '@/modules/client-imports/read-sheet'
import type { RawCatalog } from './template-imports.types'

const WORKER_PATH = workerUrl(import.meta.url, 'read-catalog-worker')

// Reads the uploaded tasks/OS workbook in an isolated thread (same limits as the client import)
export async function readCatalogWorkbook(buffer: Buffer, opts: { timeoutMs?: number } = {}): Promise<RawCatalog> {
  return readWorkbookIsolated<RawCatalog>(WORKER_PATH, buffer, { ...opts, logEvent: 'template_import_read_failed' })
}
