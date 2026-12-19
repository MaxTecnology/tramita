// Department columns of the template: the header the office sees and the department it stands for
export interface SheetMeta {
  organizationId: string
  version: string
  departmentColumns: { header: string; departmentId: string }[]
}

// One filled row of the "Clientes" sheet: header → text, plus the columns whose cell was refused
// (formula, error, boolean) — never evaluated
export interface RawRow {
  rowNumber: number
  cells: Record<string, string>
  invalidColumns: string[]
}

export interface RawSheet {
  meta: SheetMeta | null
  headers: string[]
  rows: RawRow[]
}
