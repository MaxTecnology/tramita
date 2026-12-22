import { AppError } from '@/errors/AppError'
import type { RawRow, RawSheet, ValidationContext } from './client-imports.types'
import { BASE_COLUMNS, CONTACT_COLUMNS } from './template'
import { assertHeaders, validateRows } from './validate-rows'

const ORG = 'org1'
const FISCAL = { id: 'dep-fiscal', header: 'Fiscal: responsável' }
const PESSOAL = { id: 'dep-pessoal', header: 'Pessoal: responsável' }
const GONE = { id: 'dep-gone', header: 'Antigo: responsável' }
const ANA = 'Ana Admin (ana@x.com)'
const BIA = 'Bia (bia@x.com)'

function context(overrides: Partial<ValidationContext> = {}): ValidationContext {
  const city = (ibgeCode: number, name: string) => ({
    ibgeCode, name, key: name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(),
  })
  return {
    organizationId: ORG,
    departments: [
      { id: FISCAL.id, name: 'Fiscal', responsibles: new Map([['ana@x.com', 'u-ana'], ['bia@x.com', 'u-bia']]) },
      { id: PESSOAL.id, name: 'Pessoal', responsibles: new Map([['ana@x.com', 'u-ana']]) },
    ],
    municipalities: new Map([['SE', [
      city(2800308, 'Aracaju'), city(2806701, 'São Cristóvão'), city(2804805, 'Nossa Senhora do Socorro'),
      city(2800605, 'Barra dos Coqueiros'), city(2802908, 'Itabaiana'), city(2803500, 'Lagarto'),
    ]]]),
    activeClientKeys: { codigos: new Set(), cnpjs: new Set(), cpfs: new Set() },
    portalUsers: new Map(),
    staffEmails: new Set(['ana@x.com', 'bia@x.com']),
    ...overrides,
  }
}

const HEADERS = [...BASE_COLUMNS, FISCAL.header, PESSOAL.header, GONE.header, ...CONTACT_COLUMNS]

function pj(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'Código': 'C1', 'Nome / Razão social': 'ACME Ltda', 'Tipo (PF/PJ)': 'PJ', 'CNPJ / CPF': '11.222.333/0001-81',
    CEP: '49000-000', Logradouro: 'Rua A', 'Número': '10', Bairro: 'Centro', Cidade: 'Aracaju', UF: 'SE',
    [FISCAL.header]: ANA, 'Contato do portal: nome': 'Carla', 'Contato do portal: e-mail': 'carla@acme.com',
    ...overrides,
  }
}

function sheet(rows: (Record<string, string> | RawRow)[]): RawSheet {
  return {
    meta: {
      organizationId: ORG,
      version: '1',
      departmentColumns: [FISCAL, PESSOAL, GONE].map((d) => ({ header: d.header, departmentId: d.id })),
    },
    headers: HEADERS,
    rows: rows.map((r, i) => ('cells' in r && 'rowNumber' in r ? (r as RawRow) : { rowNumber: i + 2, cells: r as Record<string, string>, invalidColumns: [] })),
  }
}

const messages = (row: { problems: { message: string }[] }) => row.problems.map((p) => p.message)

describe('validateRows', () => {
  it('a complete PJ row is READY with normalized data and the department ids', () => {
    const [row] = validateRows(sheet([pj({ [PESSOAL.header]: ANA, 'Contato do portal: e-mail': ' Carla@ACME.com ', 'Contato do portal: telefone': '79 99999-0000' })]), context())
    expect(row.status).toBe('READY')
    expect(row.problems).toEqual([])
    expect(row.data).toEqual({
      company: expect.objectContaining({
        codigo: 'C1', name: 'ACME Ltda', clientType: 'PJ', cnpj: '11222333000181', cpf: null,
        estado: 'SE', ibgeCityCode: 2800308, cep: '49000-000', bairro: 'Centro', logradouro: 'Rua A', numero: '10',
      }),
      departments: [
        { departmentId: FISCAL.id, responsibleUserId: 'u-ana' },
        { departmentId: PESSOAL.id, responsibleUserId: 'u-ana' },
      ],
      contact: { name: 'Carla', email: 'carla@acme.com', phone: '79 99999-0000' },
    })
    expect(row.original['Contato do portal: e-mail']).toBe(' Carla@ACME.com ')
  })

  it('PJ without address is an error on CEP; PF without address is READY', () => {
    const [noAddress, person] = validateRows(sheet([
      pj({ CEP: '', Logradouro: '' }),
      pj({ 'Código': 'C2', 'Tipo (PF/PJ)': 'pf', 'CNPJ / CPF': '012.345.678-90', CEP: '', Logradouro: '', 'Número': '', Bairro: '', 'Contato do portal: e-mail': 'p@x.com' }),
    ]), context())
    expect(noAddress.status).toBe('ERROR')
    expect(noAddress.problems).toContainEqual({ column: 'CEP', message: 'Endereço completo é obrigatório para pessoa jurídica', level: 'error' })
    expect(person.status).toBe('READY')
    expect(person.data?.company).toMatchObject({ clientType: 'PF', cpf: '01234567890', cnpj: null })
  })

  it('city matched ignoring accents and case; unknown city suggests up to 3 similar', () => {
    const [accent, unknown] = validateRows(sheet([
      pj({ Cidade: 'SAO CRISTOVAO' }),
      pj({ 'Código': 'C2', 'CNPJ / CPF': '01234567000195', Cidade: 'Aracaj', 'Contato do portal: e-mail': 'b@x.com' }),
    ]), context())
    expect(accent.data?.company.ibgeCityCode).toBe(2806701)
    expect(unknown.status).toBe('ERROR')
    expect(unknown.problems).toContainEqual({ column: 'Cidade', message: 'Cidade não encontrada em SE. Parecidas: Aracaju', level: 'error' })
  })

  it('an invalid UF is reported once, and the type must be PF or PJ', () => {
    const [row] = validateRows(sheet([pj({ UF: 'XX', 'Tipo (PF/PJ)': 'PX' })]), context())
    expect(messages(row)).toEqual(expect.arrayContaining(['UF inválida', 'Tipo deve ser PF ou PJ']))
    expect(messages(row).filter((m) => /UF|Estado/.test(m))).toHaveLength(1)
  })

  it('required empty cells say which column to fill', () => {
    const [row] = validateRows(sheet([pj({ 'Código': '', 'Nome / Razão social': '', 'Contato do portal: nome': '' })]), context())
    expect(row.problems).toEqual(expect.arrayContaining([
      { column: 'Código', message: 'Preencha Código', level: 'error' },
      { column: 'Nome / Razão social', message: 'Preencha Nome / Razão social', level: 'error' },
      { column: 'Contato do portal: nome', message: 'Preencha Contato do portal: nome', level: 'error' },
    ]))
  })

  it('responsible not allowed in the department is an error naming both', () => {
    const [row] = validateRows(sheet([pj({ [PESSOAL.header]: BIA })]), context())
    expect(row.status).toBe('ERROR')
    expect(row.problems).toContainEqual({ column: PESSOAL.header, message: 'Bia não pode ser responsável por Pessoal', level: 'error' })
  })

  it('no department filled is an error', () => {
    const [row] = validateRows(sheet([pj({ [FISCAL.header]: '' })]), context())
    expect(row.problems).toContainEqual({ column: null, message: 'Informe o responsável de ao menos um departamento', level: 'error' })
  })

  it('a department deleted after the download: empty column ignored, filled cell is an error', () => {
    const [empty, filled] = validateRows(sheet([
      pj(),
      pj({ 'Código': 'C2', 'CNPJ / CPF': '01234567000195', [GONE.header]: ANA, 'Contato do portal: e-mail': 'b@x.com' }),
    ]), context())
    expect(empty.status).toBe('READY')
    expect(filled.problems).toContainEqual({ column: GONE.header, message: 'O departamento Antigo: responsável não existe mais. Baixe o modelo de novo.', level: 'error' })
  })

  it('existing active client by code, CNPJ or CPF is SKIPPED, not error', () => {
    const ctx = context({ activeClientKeys: { codigos: new Set(['C1']), cnpjs: new Set(['01234567000195']), cpfs: new Set(['01234567890']) } })
    const rows = validateRows(sheet([
      pj({ CEP: '' }), // also incomplete: irrelevant, it will not be imported
      pj({ 'Código': 'C2', 'CNPJ / CPF': '01.234.567/0001-95' }),
      pj({ 'Código': 'C3', 'Tipo (PF/PJ)': 'PF', 'CNPJ / CPF': '01234567890' }),
    ]), ctx)
    expect(rows.map((r) => r.status)).toEqual(['SKIPPED', 'SKIPPED', 'SKIPPED'])
    expect(rows.map(messages)).toEqual([
      ['Já existe um cliente com este código; linha ignorada'],
      ['Já existe um cliente com este CNPJ; linha ignorada'],
      ['Já existe um cliente com este CPF; linha ignorada'],
    ])
    expect(rows[0].problems[0].level).toBe('warning')
    expect(rows[0].data).toBeNull()
  })

  it('code repeated inside the sheet marks every involved row', () => {
    const rows = validateRows(sheet([
      pj(),
      pj({ 'CNPJ / CPF': '01234567000195', 'Contato do portal: e-mail': 'b@x.com' }),
      pj({ 'Código': 'C9', 'Contato do portal: e-mail': 'c@x.com' }), // same CNPJ as row 2
    ]), context())
    expect(rows.map((r) => r.status)).toEqual(['ERROR', 'ERROR', 'ERROR'])
    expect(messages(rows[0])).toEqual(expect.arrayContaining(['Código repetido nas linhas 2, 3', 'CNPJ repetido nas linhas 2, 4']))
    expect(messages(rows[1])).toContain('Código repetido nas linhas 2, 3')
    expect(messages(rows[2])).toContain('CNPJ repetido nas linhas 2, 4')
  })

  it('same e-mail with different case/spaces in two rows is the same person, name divergence warns', () => {
    const rows = validateRows(sheet([
      pj({ 'Contato do portal: e-mail': 'Joao@Grupo.com' }),
      pj({ 'Código': 'C2', 'CNPJ / CPF': '01234567000195', 'Contato do portal: e-mail': ' joao@grupo.com ', 'Contato do portal: nome': 'João S.' }),
    ]), context())
    expect(rows.map((r) => r.status)).toEqual(['READY', 'READY'])
    expect(rows[1].data?.contact).toEqual({ name: 'Carla', email: 'joao@grupo.com', phone: null })
    expect(rows[1].problems).toEqual([{ column: 'Contato do portal: nome', message: 'Mesmo e-mail com outro nome na linha 2; vale o nome da linha 2', level: 'warning' }])
  })

  it('team e-mail is an error; inactive portal contact is an error; active one warns', () => {
    const ctx = context({
      portalUsers: new Map([
        ['off@x.com', { id: 'cu-off', name: 'Off', isActive: false }],
        ['on@x.com', { id: 'cu-on', name: 'On', isActive: true }],
      ]),
    })
    const [team, off, on, bad] = validateRows(sheet([
      pj({ 'Contato do portal: e-mail': 'ANA@x.com' }),
      pj({ 'Código': 'C2', 'CNPJ / CPF': '01234567000195', 'Contato do portal: e-mail': 'off@x.com' }),
      pj({ 'Código': 'C3', 'CNPJ / CPF': '', 'Tipo (PF/PJ)': 'PF', 'Contato do portal: e-mail': 'on@x.com' }),
      pj({ 'Código': 'C4', 'Contato do portal: e-mail': 'não é email' }),
    ]), ctx)
    expect(messages(team)).toContain('Este e-mail é de alguém da equipe; o portal é para o cliente')
    expect(messages(off)).toContain('Este contato do portal está desativado. Reative-o antes de importar.')
    expect(on.problems).toContainEqual({ column: 'Contato do portal: e-mail', message: 'Contato já existe no portal: vai ganhar acesso a este cliente', level: 'warning' })
    expect(messages(bad)).toContain('E-mail inválido')
  })

  it('numeric CNPJ that lost the leading zero validates after padding', () => {
    // the reader pads 1234567000195 → "01234567000195" (Task 3)
    const [row] = validateRows(sheet([pj({ 'CNPJ / CPF': '01234567000195' })]), context())
    expect(row.status).toBe('READY')
    expect(row.data?.company.cnpj).toBe('01234567000195')
  })

  it('formula column is an error on that column', () => {
    const [row] = validateRows(sheet([{ rowNumber: 2, cells: pj({ 'Observações': '' }), invalidColumns: ['Observações'] }]), context())
    expect(row.problems).toContainEqual({ column: 'Observações', message: 'Observações: fórmulas não são aceitas; digite o valor', level: 'error' })
  })

  it('a cell cut for being too long is an error on its column', () => {
    const [row] = validateRows(sheet([{ rowNumber: 2, cells: pj({ Logradouro: 'x'.repeat(500) }), invalidColumns: [], tooLongColumns: ['Logradouro'] }]), context())
    expect(row.status).toBe('ERROR')
    expect(row.problems).toContainEqual({ column: 'Logradouro', message: 'Logradouro: texto acima de 500 caracteres', level: 'error' })
  })
})

describe('assertHeaders', () => {
  const refusal = (s: RawSheet): AppError => {
    try { assertHeaders(s, ORG) } catch (err) { return err as AppError }
    throw new Error('expected a refusal')
  }

  it('accepts the template, in any column order', () => {
    expect(() => assertHeaders({ ...sheet([]), headers: [...HEADERS].reverse() }, ORG)).not.toThrow()
  })

  it('other org, missing meta, old version and missing column → 422 messages', () => {
    const base = sheet([])
    const other = refusal({ ...base, meta: { ...base.meta!, organizationId: 'org2' } })
    expect([other.statusCode, other.message]).toEqual([422, 'Esta planilha não é o modelo deste escritório. Baixe o modelo de novo em "Baixar modelo".'])
    expect(refusal({ ...base, meta: null }).message).toBe(other.message)
    expect(refusal({ ...base, meta: { ...base.meta!, version: '0' } }).message).toBe('Modelo desatualizado. Baixe o modelo de novo.')
    expect(refusal({ ...base, headers: HEADERS.filter((h) => h !== 'Cidade') }).message).toBe('A planilha não segue o modelo: falta a coluna "Cidade".')
  })

  it('a department column deleted from the sheet → 422 naming it (the responsible would be lost silently)', () => {
    const base = sheet([])
    expect(refusal({ ...base, headers: HEADERS.filter((h) => h !== PESSOAL.header) }).message)
      .toBe(`A planilha não segue o modelo: falta a coluna "${PESSOAL.header}".`)
  })
})
