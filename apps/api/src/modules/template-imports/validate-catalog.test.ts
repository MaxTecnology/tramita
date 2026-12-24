import { describe, it, expect } from 'vitest'
import { AppError } from '@/errors/AppError'
import { normalizeName } from '@/modules/municipalities/municipalities.service'
import { DC, LC, OC, RC, LEGACY_RC, COLUMNS_BY_SHEET, type SheetName } from './catalog-columns'
import { cityKeysOf, validateCatalog, robotLabelKey } from './validate-catalog'
import type { CatalogContext, RawCatalog } from './template-imports.types'

type Cells = Record<string, string>

function raw(data: { recurring?: Cells[]; os?: Cells[]; local?: Cells[]; documents?: Cells[] }, meta = { organizationId: 'org', version: '2' }): RawCatalog {
  const sheet = (name: SheetName, rows: Cells[] = []) => ({
    headers: COLUMNS_BY_SHEET[name],
    rows: rows.map((cells, i) => ({ rowNumber: i + 2, cells, invalidColumns: [] })),
  })
  return {
    meta,
    sheets: {
      Recorrentes: sheet('Recorrentes', data.recurring),
      OS: sheet('OS', data.os),
      'Vencimento local': sheet('Vencimento local', data.local),
      Documentos: sheet('Documentos', data.documents),
    },
  }
}

const ctx = (extra: Partial<CatalogContext> = {}): CatalogContext => ({
  organizationId: 'org',
  departmentsByName: new Map([[normalizeName('Fiscal'), 'dept-fiscal']]),
  obligationsByLabel: new Map([[robotLabelKey('DAS – Documento de Arrecadação do Simples'), 'ob-das']]),
  existingNames: new Set(),
  cities: new Map([['campinas/SP', 3509502], ['sao paulo/SP', 3550308]]),
  ...extra,
})

const monthly = (extra: Cells = {}): Cells => ({
  [RC.name]: 'Folha', [RC.department]: 'Fiscal', [RC.periodicity]: 'Mensal', [RC.dueDay]: '10', ...extra,
})
const os = (extra: Cells = {}): Cells => ({ [OC.name]: 'Alteração contratual', [OC.department]: 'Fiscal', ...extra })

function refusal(fn: () => unknown): AppError {
  try {
    fn()
  } catch (err) {
    if (err instanceof AppError) return err
    throw err
  }
  throw new Error('expected a refusal')
}

describe('validateCatalog — the workbook as a whole', () => {
  it('refuses a template of another office', () => {
    const err = refusal(() => validateCatalog(raw({}, { organizationId: 'other', version: '2' }), ctx()))
    expect([err.statusCode, err.message]).toEqual([422, 'Esta planilha é de outro escritório. Baixe o modelo de novo.'])
  })

  it('refuses a workbook without Meta as not of this office', () => {
    const r = raw({})
    r.meta = null
    expect(refusal(() => validateCatalog(r, ctx())).message).toBe('Esta planilha é de outro escritório. Baixe o modelo de novo.')
  })

  it('refuses a template version it does not know', () => {
    const err = refusal(() => validateCatalog(raw({}, { organizationId: 'org', version: '0' }), ctx()))
    expect(err.message).toBe('Modelo desatualizado. Baixe o modelo de novo.')
  })

  it('refuses a missing sheet', () => {
    const r = raw({})
    r.sheets.OS = null
    expect(refusal(() => validateCatalog(r, ctx())).message).toBe('A planilha não segue o modelo: falta a aba "OS".')
  })

  it('refuses a missing required column, accepts a missing optional one with a warning', () => {
    const r = raw({ recurring: [monthly()] })
    const recurring = r.sheets.Recorrentes
    if (!recurring) throw new Error('sheet')
    recurring.headers = recurring.headers.filter((h) => h !== RC.visibleToClient)
    const v = validateCatalog(r, ctx())
    expect(v.problems).toEqual([{
      sheet: 'Recorrentes', rowNumber: null, column: RC.visibleToClient, level: 'warning',
      message: 'A coluna não está na aba: vale o valor entre parênteses para todas as linhas.',
    }])
    expect(v.rows[0]?.outcome).toBe('create')
    recurring.headers = recurring.headers.filter((h) => h !== RC.periodicity)
    expect(refusal(() => validateCatalog(r, ctx())).message).toBe('A aba "Recorrentes" não tem a coluna "Periodicidade*".')
  })
})

describe('validateCatalog — renamed or unknown columns', () => {
  it('a renamed optional column is warned twice: the model column is missing and the new name is ignored', () => {
    const r = raw({ recurring: [monthly({ 'Cliente vê': 'Não' })] })
    const recurring = r.sheets.Recorrentes
    if (!recurring) throw new Error('sheet')
    recurring.headers = [...recurring.headers.filter((h) => h !== RC.visibleToClient), 'Cliente vê', '']
    const v = validateCatalog(r, ctx())
    expect(v.problems).toEqual([
      { sheet: 'Recorrentes', rowNumber: null, column: RC.visibleToClient, level: 'warning', message: 'A coluna não está na aba: vale o valor entre parênteses para todas as linhas.' },
      { sheet: 'Recorrentes', rowNumber: null, column: 'Cliente vê', level: 'warning', message: 'Esta coluna não faz parte do modelo e foi ignorada.' },
    ])
  })
})

describe('validateCatalog — a spreadsheet of the first template', () => {
  const v1 = (cells: Cells) => {
    const r = raw({ recurring: [monthly(cells)] }, { organizationId: 'org', version: '1' })
    const recurring = r.sheets.Recorrentes
    if (!recurring) throw new Error('sheet')
    recurring.headers = [...recurring.headers.filter((h) => h !== RC.extraLead), LEGACY_RC.generationDay, LEGACY_RC.generationOffset]
    return validateCatalog(r, ctx())
  }

  it.each([
    ['mesmo mês do vencimento', 0], ['mês anterior ao vencimento', 0], ['2 meses antes do vencimento', 1], ['3 meses antes do vencimento', 2],
  ])('"%s" → extra lead %i, and the day is ignored with a warning', (offset, extraLeadMonths) => {
    const v = v1({ [LEGACY_RC.generationOffset]: offset, [LEGACY_RC.generationDay]: '5' })
    expect(v.payload.recurring[0]?.input).toMatchObject({ extraLeadMonths })
    expect(v.problems).toEqual([expect.objectContaining({ sheet: 'Recorrentes', rowNumber: null, column: LEGACY_RC.generationDay, level: 'warning' })])
  })

  it('an unknown value there is still an error; weekly never read it', () => {
    expect(v1({ [LEGACY_RC.generationOffset]: 'sei lá' }).problems).toContainEqual(expect.objectContaining({ rowNumber: 2, column: LEGACY_RC.generationOffset, level: 'error' }))
    expect(v1({ [LEGACY_RC.generationOffset]: 'sei lá', [RC.periodicity]: 'Semanal', [RC.dueDay]: 'Quarta' }).rows[0]?.outcome).toBe('create')
  })
})

describe('validateCatalog — Recorrentes', () => {
  it('extra lead: Não, or 1 to 6 months', () => {
    expect(validateCatalog(raw({ recurring: [monthly({ [RC.extraLead]: '2 meses' })] }), ctx()).payload.recurring[0]?.input).toMatchObject({ extraLeadMonths: 2 })
    expect(validateCatalog(raw({ recurring: [monthly({ [RC.extraLead]: '7 meses' })] }), ctx()).problems[0]).toMatchObject({ column: RC.extraLead, message: 'Escolha Não ou de 1 mês a 6 meses.' })
  })

  it('builds the same input the screen sends, with the screen defaults', () => {
    const v = validateCatalog(raw({ recurring: [monthly()] }), ctx())
    expect(v.problems).toEqual([])
    expect(v.rows).toEqual([{ sheet: 'Recorrentes', rowNumber: 2, name: 'Folha', outcome: 'create' }])
    expect(v.payload.recurring).toEqual([{
      rowNumber: 2, name: 'Folha',
      input: {
        departmentId: 'dept-fiscal', title: 'Folha', description: undefined, periodicity: 'MONTHLY', priority: 'MEDIUM',
        dueDayOfPeriod: 10, dueBusinessDayRoll: 'NONE', dueMonthAnchor: 1, competenceMonthOffset: 1,
        targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', extraLeadMonths: 0,
        autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true, notifyViaEmail: false, visibleToClient: true,
        isActive: true, documentRequests: [], documentDeliveries: [], dueScope: 'FEDERAL', onlyListedLocations: false, dueRules: [],
      },
    }])
  })

  it('accepts Sim/Não with any case and spaces; anything else is an error with the column', () => {
    const ok = validateCatalog(raw({ recurring: [monthly({ [RC.visibleToClient]: 'Não ', [RC.email]: 'sim' })] }), ctx())
    expect(ok.payload.recurring[0]?.input).toMatchObject({ visibleToClient: false, notifyViaEmail: true })
    const bad = validateCatalog(raw({ recurring: [monthly({ [RC.visibleToClient]: 'S' })] }), ctx())
    expect(bad.problems).toEqual([{ sheet: 'Recorrentes', rowNumber: 2, column: 'Cliente vê (Sim)', message: 'Use Sim ou Não.', level: 'error' }])
    expect(bad.rows[0]?.outcome).toBe('error')
    expect(bad.payload.recurring).toEqual([])
  })

  it('weekly takes the weekday name and ignores the month column', () => {
    const v = validateCatalog(raw({ recurring: [monthly({
      [RC.periodicity]: 'Semanal', [RC.dueDay]: 'Quarta', [RC.months]: 'Março',
    })] }), ctx())
    expect(v.problems).toEqual([])
    expect(v.payload.recurring[0]?.input).toMatchObject({ periodicity: 'WEEKLY', dueDayOfPeriod: 3, dueMonthAnchor: 1 })
    expect(validateCatalog(raw({ recurring: [monthly({ [RC.periodicity]: 'semanal', [RC.dueDay]: '9' })] }), ctx()).problems[0])
      .toMatchObject({ column: RC.dueDay, message: 'Use Segunda a Domingo (ou 1 a 7).' })
  })

  it('quarterly needs the month group; annual needs the month', () => {
    const q = validateCatalog(raw({ recurring: [monthly({ [RC.periodicity]: 'Trimestral', [RC.months]: 'Fev, Mai, Ago, Nov' })] }), ctx())
    expect(q.payload.recurring[0]?.input.dueMonthAnchor).toBe(2)
    const a = validateCatalog(raw({ recurring: [monthly({ [RC.periodicity]: 'Anual', [RC.months]: 'marco' })] }), ctx())
    expect(a.payload.recurring[0]?.input.dueMonthAnchor).toBe(3)
    const missing = validateCatalog(raw({ recurring: [monthly({ [RC.periodicity]: 'Trimestral' })] }), ctx())
    expect(missing.problems[0]).toMatchObject({ column: RC.months, message: 'Escolha os meses (obrigatório no trimestral).' })
  })

  it('a department that is not of the office is an error on its column', () => {
    const v = validateCatalog(raw({ recurring: [monthly({ [RC.department]: 'Contábil' })] }), ctx())
    expect(v.problems[0]).toMatchObject({ column: RC.department, message: 'Departamento não encontrado.' })
  })

  it('numbers out of range and a text longer than 500 are errors', () => {
    const v = validateCatalog(raw({ recurring: [monthly({ [RC.dueDay]: '32', [RC.description]: 'x'.repeat(501) })] }), ctx())
    expect(v.problems).toEqual([
      expect.objectContaining({ column: RC.dueDay, message: 'Use um número de 1 a 31.' }),
      expect.objectContaining({ column: RC.description, message: 'Texto acima de 500 caracteres.' }),
    ])
  })

  it('a formula in a cell is an error on its column', () => {
    const r = raw({ recurring: [monthly()] })
    const row = r.sheets.Recorrentes?.rows[0]
    if (!row) throw new Error('row')
    row.invalidColumns = [RC.dueDay]
    delete row.cells[RC.dueDay]
    expect(validateCatalog(r, ctx()).problems[0]).toMatchObject({ column: RC.dueDay, message: 'Digite o valor (fórmulas não são aceitas).' })
  })
})

describe('validateCatalog — names', () => {
  it('a name already in the office (another spelling) is skipped, and its documents ignored', () => {
    const v = validateCatalog(raw({
      recurring: [monthly({ [RC.name]: 'DCTF Web' })],
      documents: [{ [DC.owner]: 'dctf web', [DC.kind]: 'Entregue', [DC.document]: 'Recibo' }],
    }), ctx({ existingNames: new Set([normalizeName('dctf  web')]) }))
    expect(v.problems).toEqual([])
    expect(v.rows).toEqual([
      { sheet: 'Recorrentes', rowNumber: 2, name: 'DCTF Web', outcome: 'skip' },
      { sheet: 'Documentos', rowNumber: 2, name: 'dctf web', outcome: 'ignored' },
    ])
    expect(v.payload.recurring).toEqual([])
  })

  it('the same name in Recorrentes and OS is an error on both rows', () => {
    const v = validateCatalog(raw({ recurring: [monthly()], os: [os({ [OC.name]: 'FOLHA' })] }), ctx())
    expect(v.problems).toEqual([
      { sheet: 'Recorrentes', rowNumber: 2, column: RC.name, message: 'Nome repetido na planilha (também na aba OS).', level: 'error' },
      { sheet: 'OS', rowNumber: 2, column: OC.name, message: 'Nome repetido na planilha (também na aba Recorrentes).', level: 'error' },
    ])
    expect(v.payload).toEqual({ recurring: [], os: [] })
  })

  it('a reference to a name that is not in the workbook is an error', () => {
    const v = validateCatalog(raw({ documents: [{ [DC.owner]: 'Folha', [DC.kind]: 'Entregue', [DC.document]: 'Recibo' }] }), ctx())
    expect(v.problems).toEqual([{ sheet: 'Documentos', rowNumber: 2, column: DC.owner, message: 'Não há tarefa nem OS com esse nome na planilha.', level: 'error' }])
  })
})

describe('validateCatalog — Vencimento local', () => {
  it('state rows make the task state-scoped', () => {
    const v = validateCatalog(raw({
      recurring: [monthly()],
      local: [{ [LC.task]: 'Folha', [LC.uf]: 'sp', [LC.dueDay]: '15', [LC.dueRoll]: 'Adiar' }, { [LC.task]: 'Folha', [LC.uf]: 'RJ', [LC.dueDay]: '20' }],
    }), ctx())
    expect(v.problems).toEqual([])
    expect(v.payload.recurring[0]?.input).toMatchObject({
      dueScope: 'STATE',
      dueRules: [{ uf: 'SP', dueDayOfPeriod: 15, dueBusinessDayRoll: 'FORWARD' }, { uf: 'RJ', dueDayOfPeriod: 20, dueBusinessDayRoll: 'NONE' }],
    })
  })

  it('city rows resolve Nome/UF without accents or case and make the task city-scoped', () => {
    const v = validateCatalog(raw({
      recurring: [monthly({ [RC.onlyListed]: 'Sim' })],
      local: [{ [LC.task]: 'Folha', [LC.city]: 'São Paulo/sp', [LC.dueDay]: '5' }],
    }), ctx())
    expect(v.payload.recurring[0]?.input).toMatchObject({
      dueScope: 'CITY', onlyListedLocations: true, dueRules: [{ ibgeCityCode: 3550308, dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE' }],
    })
  })

  it('mixing states and cities for one task is an error', () => {
    const v = validateCatalog(raw({
      recurring: [monthly()],
      local: [{ [LC.task]: 'Folha', [LC.uf]: 'SP', [LC.dueDay]: '15' }, { [LC.task]: 'Folha', [LC.city]: 'Campinas/SP', [LC.dueDay]: '5' }],
    }), ctx())
    expect(v.problems).toEqual([{ sheet: 'Recorrentes', rowNumber: 2, column: null, message: 'Use só estados ou só cidades para a mesma tarefa.', level: 'error' }])
    expect(v.payload.recurring).toEqual([])
  })

  it('a row needs UF or Cidade, not both; an unknown city says where it looked', () => {
    const v = validateCatalog(raw({
      recurring: [monthly()],
      local: [
        { [LC.task]: 'Folha', [LC.uf]: 'SP', [LC.city]: 'Campinas/SP', [LC.dueDay]: '15' },
        { [LC.task]: 'Folha', [LC.dueDay]: '15' },
        { [LC.task]: 'Folha', [LC.city]: 'Atlantis/SP', [LC.dueDay]: '15' },
      ],
    }), ctx())
    expect(v.problems.map((p) => [p.rowNumber, p.message])).toEqual([
      [2, 'Preencha a UF ou a Cidade (só uma das duas).'],
      [3, 'Preencha a UF ou a Cidade (só uma das duas).'],
      [4, 'Cidade não encontrada em SP.'],
    ])
  })

  it('more than 5.600 places for one task is an error on the task', () => {
    const local = Array.from({ length: 5601 }, () => ({ [LC.task]: 'Folha', [LC.city]: 'Campinas/SP', [LC.dueDay]: '5' }))
    const v = validateCatalog(raw({ recurring: [monthly()], local }), ctx())
    expect(v.problems).toContainEqual({ sheet: 'Recorrentes', rowNumber: 2, column: null, message: 'Mais de 5.600 locais para a mesma tarefa.', level: 'error' })
  })

  it('a row pointing to an OS is an error', () => {
    const v = validateCatalog(raw({ os: [os()], local: [{ [LC.task]: 'Alteração contratual', [LC.uf]: 'SP', [LC.dueDay]: '5' }] }), ctx())
    expect(v.problems[0]).toMatchObject({ sheet: 'Vencimento local', column: LC.task, message: 'Vencimento local vale só para tarefas recorrentes.' })
  })
})

describe('validateCatalog — Documentos and OS', () => {
  it('documents go to their task or OS in order, with the robot type by label', () => {
    const v = validateCatalog(raw({
      recurring: [monthly()],
      os: [os({ [OC.requiresCompetence]: 'Sim' })],
      documents: [
        { [DC.owner]: 'Folha', [DC.kind]: 'Pedido ao cliente', [DC.document]: 'Ponto' },
        { [DC.owner]: 'Folha', [DC.kind]: 'Entregue', [DC.document]: 'Resumo' },
        { [DC.owner]: 'Folha', [DC.kind]: 'entregue', [DC.document]: 'DAS', [DC.payment]: 'Sim', [DC.robot]: 'das – documento de arrecadação do simples' },
        { [DC.owner]: 'Alteração contratual', [DC.kind]: 'Pedido ao cliente', [DC.document]: 'Contrato' },
      ],
    }), ctx())
    expect(v.problems).toEqual([])
    expect(v.payload.recurring[0]?.input).toMatchObject({
      documentRequests: [{ name: 'Ponto' }],
      documentDeliveries: [
        { name: 'Resumo', requiresPayment: false, obligationTypeId: null },
        { name: 'DAS', requiresPayment: true, obligationTypeId: 'ob-das' },
      ],
    })
    expect(v.payload.os[0]?.input).toMatchObject({ documentRequests: [{ name: 'Contrato' }], documentDeliveries: [] })
  })

  it('an unknown robot label and a payment guide asked to the client are errors', () => {
    const v = validateCatalog(raw({
      recurring: [monthly()],
      documents: [
        { [DC.owner]: 'Folha', [DC.kind]: 'Entregue', [DC.document]: 'Guia', [DC.robot]: 'FGTS – Desativado' },
        { [DC.owner]: 'Folha', [DC.kind]: 'Pedido ao cliente', [DC.document]: 'Extrato', [DC.payment]: 'Sim' },
      ],
    }), ctx())
    expect(v.problems.map((p) => [p.rowNumber, p.column, p.message])).toEqual([
      [2, DC.robot, 'Tipo do robô não encontrado.'],
      [3, DC.payment, 'Pedido ao cliente não tem guia de pagamento nem tipo do robô.'],
    ])
  })

  it('the robot label typed with a plain hyphen, another dash or other spacing is the same robot type', () => {
    const v = validateCatalog(raw({
      recurring: [monthly()],
      documents: ['DAS - Documento de Arrecadação do Simples', 'das—documento de arrecadacao do simples', 'DAS-Documento de Arrecadação do Simples']
        .map((label, i) => ({ [DC.owner]: 'Folha', [DC.kind]: 'Entregue', [DC.document]: `Guia ${i}`, [DC.robot]: label })),
    }), ctx())
    expect(v.problems).toEqual([])
    expect(v.payload.recurring[0]?.input.documentDeliveries?.map((d) => d.obligationTypeId)).toEqual(['ob-das', 'ob-das', 'ob-das'])
  })

  it('OS defaults are the screen ones', () => {
    const v = validateCatalog(raw({ os: [os({ [OC.deadline]: '5' })] }), ctx())
    expect(v.payload.os).toEqual([{
      rowNumber: 2, name: 'Alteração contratual',
      input: {
        name: 'Alteração contratual', description: null, departmentId: 'dept-fiscal', priority: 'MEDIUM', visibleToClient: true,
        requiresCompetence: false, deadlineBusinessDays: 5, autoCompleteOnAllDelivered: false, usableStandalone: true,
        usableInProcess: false, isActive: true, documentRequests: [], documentDeliveries: [],
      },
    }])
  })

  it('an OS name over 120 characters is an error', () => {
    const v = validateCatalog(raw({ os: [os({ [OC.name]: 'x'.repeat(121) })] }), ctx())
    expect(v.problems[0]).toMatchObject({ column: OC.name, message: 'Nome com mais de 120 caracteres.' })
  })
})

describe('cityKeysOf', () => {
  it('lists every Nome/UF typed, once', () => {
    expect(cityKeysOf(raw({ local: [
      { [LC.task]: 'Folha', [LC.city]: 'Campinas/sp' }, { [LC.task]: 'DCTF', [LC.city]: ' campinas / SP ' }, { [LC.task]: 'X', [LC.uf]: 'RJ' },
      { [LC.task]: 'Y', [LC.city]: 'sem uf' },
    ] }))).toEqual([{ name: 'Campinas', uf: 'SP' }])
  })
})
