import type { CompanyFields } from '@/modules/clients/clients.schema'

// Department columns of the template: the header the office sees and the department it stands for
export interface SheetMeta {
  organizationId: string
  version: string
  departmentColumns: { header: string; departmentId: string }[]
}

// One filled row of the "Clientes" sheet: header → text, plus the columns whose cell was refused
// (formula, error, boolean) — never evaluated — and, when the reader caps the size, the columns whose
// text was cut (present only when there is one)
export interface RawRow {
  rowNumber: number
  cells: Record<string, string>
  invalidColumns: string[]
  tooLongColumns?: string[]
}

export interface RawSheet {
  meta: SheetMeta | null
  headers: string[]
  rows: RawRow[]
}


export type RowStatus = 'READY' | 'SKIPPED' | 'ERROR'

export interface RowProblem {
  column: string | null
  message: string
  level: 'error' | 'warning'
}

// A row ready for the client registration (what the worker turns into a client)
export interface ImportClientData {
  company: CompanyFields
  departments: { departmentId: string; responsibleUserId: string }[]
  contact: { name: string; email: string; phone: string | null }
}

export interface PreviewRow {
  rowNumber: number
  status: RowStatus
  data: ImportClientData | null
  original: Record<string, string>
  problems: RowProblem[]
}

// What the office has right now, loaded once per upload (validateRows never touches the database)
export interface ValidationContext {
  organizationId: string
  // Every department of the office; responsibles: e-mail → user id of who may answer for it now
  departments: { id: string; name: string; responsibles: Map<string, string> }[]
  municipalities: Map<string, { ibgeCode: number; name: string; key: string }[]>
  activeClientKeys: { codigos: Set<string>; cnpjs: Set<string>; cpfs: Set<string> }
  portalUsers: Map<string, { id: string; name: string; isActive: boolean }>
  staffEmails: Set<string>
}
