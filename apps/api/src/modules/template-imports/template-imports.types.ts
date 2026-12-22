import type { RawRow } from '@/modules/client-imports/client-imports.types'
import type { SheetName } from './catalog-columns'
import type { NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import type { CreateOSModelBody } from '@/modules/os-models/os-models.schema'
import type { NextOccurrence } from './catalog-dates'

export type { NextOccurrence }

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

export interface SheetProblem {
  sheet: SheetName | null
  rowNumber: number | null
  column: string | null
  message: string
  level: 'error' | 'warning'
}

// create: will be created · skip: name already in the office · ignored: belongs to a skipped (or
// unresolvable) task/OS · error: has a problem
export type RowOutcome = 'create' | 'skip' | 'ignored' | 'error'

// What the database tells the validation (built by the service; the validation itself is pure)
export interface CatalogContext {
  organizationId: string
  // normalizeName(name) → id
  departmentsByName: Map<string, string>
  // normalizeName(label) → id; only active robot types, global or of this office
  obligationsByLabel: Map<string, string>
  // normalizeName of every recurring task title and OS model name of the office, active or not
  existingNames: Set<string>
  // `${normalizeName(city)}/${UF}` → IBGE code
  cities: Map<string, number>
}

export interface CatalogRecurringItem { rowNumber: number; name: string; input: NewTemplate }
export interface CatalogOSItem { rowNumber: number; name: string; input: CreateOSModelBody }
export interface CatalogPayload { recurring: CatalogRecurringItem[]; os: CatalogOSItem[] }
export interface CatalogRowView { sheet: SheetName; rowNumber: number; name: string; outcome: RowOutcome }
export interface CatalogValidation { payload: CatalogPayload; rows: CatalogRowView[]; problems: SheetProblem[] }


// What the screen shows for an upload; `next` is keyed by the Recorrentes row number
export interface CatalogPreview { rows: CatalogRowView[]; problems: SheetProblem[]; next: Record<number, NextOccurrence[]> }

export interface ImportCounts { recurringToCreate: number; osToCreate: number; skipped: number; errors: number }
export interface ImportResult { recurring: { id: string; name: string }[]; os: { id: string; name: string }[] }

export interface TemplateImportView {
  id: string
  fileName: string
  // EXPIRED: a preview older than PREVIEW_TTL_DAYS (computed when read, never stored)
  status: 'PREVIEW' | 'IMPORTED' | 'EXPIRED'
  createdAt: string
  confirmedAt: string | null
  createdBy: string | null
  confirmedBy: string | null
  counts: ImportCounts
  canConfirm: boolean
  preview: CatalogPreview
  result: ImportResult | null
}

export type TemplateImportSummary = Omit<TemplateImportView, 'preview' | 'result' | 'canConfirm'>
