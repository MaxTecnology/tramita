import { newPasswordSchema } from '@/lib/password-policy'
import { z } from 'zod'
import { LIST_LIMITS, listOf } from '@/lib/list-limits'
import { cnpjValido, cpfValido, soDigitos } from '@/lib/documento'
import { UFS } from '@/lib/uf'

const optionalText = z
  .string()
  .nullish()
  .transform((v) => (v && v.trim() ? v.trim() : null))

// State and city are required of every client (PF and PJ) and checked on their own; the city's
// name is not taken from the body: it comes from the IBGE table (service)
const PJ_ADDRESS_FIELDS = ['cep', 'bairro', 'logradouro', 'numero'] as const

const emptyToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v)

const estadoSchema = z.preprocess(
  emptyToUndefined,
  z.enum(UFS, {
    errorMap: (issue) => ({ message: issue.code === 'invalid_type' ? 'Informe o estado do cliente' : 'Estado inválido' }),
  }),
)

const ibgeCityCodeSchema = z.preprocess(
  emptyToUndefined,
  z.number({ required_error: 'Informe a cidade do cliente', invalid_type_error: 'Informe a cidade do cliente' })
    .int('Informe a cidade do cliente').min(1, 'Informe a cidade do cliente').max(9999999, 'Informe a cidade do cliente'),
)

const companyFieldsObject = z.object({
  name: z.string({ required_error: 'Informe o nome do cliente' }).trim().min(2, 'Informe o nome do cliente'),
  codigo: z
    .string({ required_error: 'Informe o código do cliente' })
    .trim()
    .min(1, 'Informe o código do cliente'),
  clientType: z.enum(['PF', 'PJ']).default('PJ'),
  cnpj: optionalText,
  cpf: optionalText,
  // Identificadores alternativos usados pelo robô de leitura de documentos fiscais (document-reader)
  // pra casar CNPJ de filial/produtor rural/contribuinte estadual quando o CNPJ principal não bate.
  cei: optionalText,
  caepf: optionalText,
  inscricaoEstadual: optionalText,
  whatsapp: optionalText,
  phone: optionalText,
  notes: optionalText,
  cep: optionalText,
  estado: estadoSchema,
  ibgeCityCode: ibgeCityCodeSchema,
  bairro: optionalText,
  logradouro: optionalText,
  numero: optionalText,
  complemento: optionalText,
})

type CompanyFieldsInput = z.infer<typeof companyFieldsObject>

// Regras compartilhadas entre o schema só-empresa e o corpo completo do cadastro — Zod não deixa
// estender um schema que já tem refine/transform, então as regras ficam em funções.
function refineCompanyFields(data: CompanyFieldsInput, ctx: z.RefinementCtx) {
  if (data.clientType === 'PJ') {
    if (!data.cnpj) ctx.addIssue({ code: 'custom', path: ['cnpj'], message: 'Informe o CNPJ' })
    else if (!cnpjValido(data.cnpj)) ctx.addIssue({ code: 'custom', path: ['cnpj'], message: 'CNPJ inválido' })
    if (PJ_ADDRESS_FIELDS.some((f) => !data[f])) {
      ctx.addIssue({ code: 'custom', path: ['endereco'], message: 'Endereço completo é obrigatório para pessoa jurídica' })
    }
  } else {
    if (!data.cpf) ctx.addIssue({ code: 'custom', path: ['cpf'], message: 'Informe o CPF' })
    else if (!cpfValido(data.cpf)) ctx.addIssue({ code: 'custom', path: ['cpf'], message: 'CPF inválido' })
  }
}

// Só dígitos, e só o documento do tipo do cliente: um CNPJ que sobrou de quando o cliente era PJ
// ocuparia o índice único e poderia casar documento errado no robô de leitura.
function normalizeDocuments<T extends { clientType: 'PF' | 'PJ'; cnpj: string | null; cpf: string | null }>(data: T): T {
  return {
    ...data,
    cnpj: data.clientType === 'PJ' && data.cnpj ? soDigitos(data.cnpj) : null,
    cpf: data.clientType === 'PF' && data.cpf ? soDigitos(data.cpf) : null,
  }
}

export const companyFieldsSchema = companyFieldsObject.superRefine(refineCompanyFields).transform(normalizeDocuments)

export type CompanyFields = z.infer<typeof companyFieldsSchema>

const departmentIdsSchema = listOf(z.string().cuid(), LIST_LIMITS.departments, 'departamentos').min(1, 'Selecione ao menos um departamento para o usuário')

const clientUserLinkSchema = z.union([
  z.object({
    existingId: z.string().cuid(),
    departmentIds: departmentIdsSchema,
  }),
  z.object({
    name: z.string().trim().min(2, 'Informe o nome do usuário'),
    email: z.string().trim().toLowerCase().email('E-mail inválido'),
    // Without a password the person gets an invite to create theirs
    password: newPasswordSchema.optional(),
    phone: z.string().optional(),
    departmentIds: departmentIdsSchema,
  }),
])

export type ClientUserLink = z.infer<typeof clientUserLinkSchema>

// Corpo do cadastro e da edição de cliente: substituição completa (empresa + departamentos
// atendidos com responsável + usuários do portal), sempre enviado inteiro pelo formulário em abas.
export const clientBodySchema = companyFieldsObject
  .extend({
    departments: z
      .array(z.object({ departmentId: z.string().cuid(), responsibleUserId: z.string().cuid() }), {
        required_error: 'Selecione ao menos um departamento que atende o cliente',
      })
      .min(1, 'Selecione ao menos um departamento que atende o cliente')
      .max(LIST_LIMITS.departments, `Até ${LIST_LIMITS.departments} departamentos por cliente`),
    clientUsers: z
      .array(clientUserLinkSchema, { required_error: 'Adicione pelo menos um usuário' })
      .min(1, 'Adicione pelo menos um usuário')
      .max(LIST_LIMITS.portalUsers, `Até ${LIST_LIMITS.portalUsers} usuários por cliente`),
  })
  .superRefine(refineCompanyFields)
  .transform(normalizeDocuments)

export type ClientBody = z.infer<typeof clientBodySchema>
export type ServedDepartmentInput = ClientBody['departments'][number]

export const listClientsQuerySchema = z.object({
  includeInactive: z.coerce.boolean().default(false),
})

export type ListClientsQuery = z.infer<typeof listClientsQuerySchema>
