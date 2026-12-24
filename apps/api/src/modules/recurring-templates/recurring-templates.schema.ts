import { z } from 'zod'
import { ufSchema } from '@/lib/uf'

export const documentRequestItemSchema = z.object({
  name: z.string().trim().min(1, 'Nome do documento obrigatório'),
})

// Delivery = document the office sends to the client; a payment guide (DAS, FGTS) is tracked as
// paid/unpaid in the client portal, an extract/declaration is not.
export const documentDeliveryItemSchema = z.object({
  name: z.string().trim().min(1, 'Nome do documento obrigatório'),
  requiresPayment: z.boolean().default(false),
  // Robot: the obligation the document reader recognizes for this document (DAS, FGTS...)
  obligationTypeId: z.string().cuid().nullable().optional(),
})

// Due date of the template in one place: a state (scope STATE) or a city (scope CITY). The shape is
// checked against the template's scope in the service (on update the scope may be the stored one).
export const dueRuleSchema = z.object({
  uf: ufSchema.optional(),
  ibgeCityCode: z.number().int().min(1).max(9999999, 'Cidade não encontrada').optional(),
  dueDayOfPeriod: z.number().int().min(1).max(31),
  dueBusinessDayRoll: z.enum(['NONE', 'FORWARD', 'BACKWARD']).default('NONE'),
})

export type DueRuleInput = z.infer<typeof dueRuleSchema>

// Each one goes to every task of the template: without a limit, one office could take the memory of all
const MAX_DOCUMENTS = 50
const documentName = z.string().trim().min(1, 'Nome do documento obrigatório').max(200, 'O nome do documento pode ter até 200 caracteres')
const TOO_MANY = `Até ${MAX_DOCUMENTS} documentos por lista`

export const createTemplateSchema = z.object({
  departmentId: z.string().cuid(),
  title: z.string().trim().min(1, 'Título obrigatório').max(200, 'O título pode ter até 200 caracteres'),
  description: z.string().max(10_000, 'As instruções podem ter até 10.000 caracteres').optional(),
  periodicity: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),

  dueDayOfPeriod: z.number().int().min(1).max(31),
  dueBusinessDayRoll: z.enum(['NONE', 'FORWARD', 'BACKWARD']).default('NONE'),

  // QUARTERLY: 1-3, define o grupo de meses (1="Jan,Abr,Jul,Out", 2="Fev,Mai,Ago,Nov",
  // 3="Mar,Jun,Set,Dez"). ANNUAL: 1-12, mês literal do vencimento. Ignorado por MONTHLY/WEEKLY.
  dueMonthAnchor: z.number().int().min(1).max(12).default(1),

  competenceMonthOffset: z.number().int().min(0).default(1),

  targetOffsetDays: z.number().int().default(0),
  targetBusinessDayRoll: z.enum(['NONE', 'FORWARD', 'BACKWARD']).default('NONE'),

  // Months beyond the office rule ("every day 20, what is due next month")
  extraLeadMonths: z.number().int().min(0).max(6, 'A antecedência extra vai até 6 meses').default(0),

  // No longer used: accepted from screens opened before the office rule existed
  generationMonthOffset: z.number().int().min(0).default(1),
  generationDayOfPeriod: z.number().int().min(1).max(31).default(20),

  autoCompleteOnAllActivitiesDone: z.boolean().default(false),
  notifyViaWhatsapp: z.boolean().default(true),
  notifyViaEmail: z.boolean().default(false),
  visibleToClient: z.boolean().default(true),
  isActive: z.boolean().default(true),

  documentRequests: z.array(documentRequestItemSchema.extend({ name: documentName })).max(MAX_DOCUMENTS, TOO_MANY).default([]),
  documentDeliveries: z.array(documentDeliveryItemSchema.extend({ name: documentName })).max(MAX_DOCUMENTS, TOO_MANY).default([]),

  dueScope: z.enum(['FEDERAL', 'STATE', 'CITY']).default('FEDERAL'),
  onlyListedLocations: z.boolean().default(false),
  // Sent → replaces the template's rules
  dueRules: z.array(dueRuleSchema).max(5600).default([]),
})

export const updateTemplateSchema = createTemplateSchema.partial().extend({
  // departmentId/periodicity ficam editáveis também — não há razão pra travar depois de criado
})

export type CreateTemplateBody = z.infer<typeof createTemplateSchema>
export type UpdateTemplateBody = z.infer<typeof updateTemplateSchema>

export const createAssignmentSchema = z.object({
  clientId: z.string().cuid(),
})

export const assignmentsQuerySchema = z.object({ q: z.string({ message: 'Busca inválida' }).max(200, 'Busca muito longa').optional() })

export const updateAssignmentSchema = z.object({
  isActive: z.boolean().optional(),
})

export type CreateAssignmentBody = z.infer<typeof createAssignmentSchema>
export type UpdateAssignmentBody = z.infer<typeof updateAssignmentSchema>

// Due month ("2027-02") or ISO week ("2027-W05")
export const duePeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2]|W(0[1-9]|[1-4]\d|5[0-3]))$/, 'Período de vencimento inválido')

export const bulkGenerateSchema = z.object({
  dueMonth: z.string().datetime(),
  // Only this period (one failed week, not the whole month); dueMonth then counts only if the period is from
  // before a change of periodicity
  duePeriod: duePeriodSchema.optional(),
  assignmentIds: z.array(z.string().cuid()).min(1, 'Selecione ao menos um cliente'),
})

export type BulkGenerateBody = z.infer<typeof bulkGenerateSchema>

export const bulkRegenerateSchema = z.object({
  dueMonth: z.string().datetime(),
  assignmentIds: z.array(z.string().cuid()).min(1, 'Selecione ao menos um cliente'),
})

export type BulkRegenerateBody = z.infer<typeof bulkRegenerateSchema>

export const generationRuleSchema = z.object({
  // Up to 28: every month has it
  day: z.number().int('Escolha um dia de 1 a 28').min(1, 'Escolha um dia de 1 a 28').max(28, 'Escolha um dia de 1 a 28'),
})

// A change not saved yet: of the office day, or of one template
export const previewRuleSchema = z.object({
  day: generationRuleSchema.shape.day.optional(),
  templateId: z.string().cuid().optional(),
  extraLeadMonths: z.number().int().min(0).max(6).optional(),
  periodicity: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL']).optional(),
  dueDayOfPeriod: z.number().int().min(1).max(31).optional(),
  dueMonthAnchor: z.number().int().min(1).max(12).optional(),
}).refine((b) => b.templateId || (b.extraLeadMonths === undefined && b.periodicity === undefined && b.dueDayOfPeriod === undefined && b.dueMonthAnchor === undefined), {
  message: 'Informe a recorrência que está sendo alterada',
})

export type PreviewRuleBody = z.infer<typeof previewRuleSchema>

export const skipOccurrencesSchema = z.object({
  templateId: z.string().cuid(),
  items: z.array(z.object({ clientId: z.string().cuid(), duePeriod: duePeriodSchema })).min(1, 'Selecione ao menos uma tarefa').max(2000, 'Dispense até 2.000 por vez'),
})

export type SkipOccurrencesBody = z.infer<typeof skipOccurrencesSchema>
