import type { RawRow } from '@/modules/client-imports/client-imports.types'
import type { SheetName } from './catalog-columns'

// Hidden "Meta" sheet of the template: which office it was generated for, and its layout version
export interface CatalogMeta {
  organizationId: string
  version: string
}

export interface RawCatalogSheet {
  headers: string[]
  rows: RawRow[]
}

// The workbook as read, before any validation: a missing sheet is null (the validation decides)
export interface RawCatalog {
  meta: CatalogMeta | null
  sheets: Record<SheetName, RawCatalogSheet | null>
}
