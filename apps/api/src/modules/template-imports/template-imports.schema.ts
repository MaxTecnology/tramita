import { z } from 'zod'
import { createTemplateSchema } from '@/modules/recurring-templates/recurring-templates.schema'
import { createOSModelSchema } from '@/modules/os-models/os-models.schema'
import { DATA_SHEETS, type SheetName } from './catalog-columns'

export const importIdParamsSchema = z.object({ id: z.string().cuid('Importação não encontrada') })

// The Json fields of template_imports, read back through these (what was written by toJson)
const sheetSchema = z.custom<SheetName>((v) => typeof v === 'string' && DATA_SHEETS.some((s) => s === v))

// Stored before the office rule existed: more than one month ahead becomes the extra lead, as in the migration
const recurringInputSchema = z.preprocess((stored) => {
  const old = z.object({ generationMonthOffset: z.number(), extraLeadMonths: z.undefined() }).passthrough().safeParse(stored)
  return old.success ? { ...old.data, extraLeadMonths: Math.min(Math.max(old.data.generationMonthOffset - 1, 0), 6) } : stored
}, createTemplateSchema)

export const catalogPayloadSchema = z.object({
  recurring: z.array(z.object({ rowNumber: z.number().int(), name: z.string(), input: recurringInputSchema })),
  os: z.array(z.object({ rowNumber: z.number().int(), name: z.string(), input: createOSModelSchema })),
})

const nextOccurrenceSchema = z.union([
  z.object({
    place: z.string().nullable(), noTask: z.literal(false), dueDate: z.string(), competence: z.string(), createdOn: z.string(),
    target: z.string().nullable(), bornLate: z.boolean(),
  }),
  z.object({ place: z.literal('demais locais'), noTask: z.literal(true) }),
])

export const catalogPreviewSchema = z.object({
  rows: z.array(z.object({
    sheet: sheetSchema, rowNumber: z.number().int(), name: z.string(), outcome: z.enum(['create', 'skip', 'ignored', 'error']),
  })),
  problems: z.array(z.object({
    sheet: sheetSchema.nullable(), rowNumber: z.number().int().nullable(), column: z.string().nullable(), message: z.string(),
    level: z.enum(['error', 'warning']),
  })),
  // Keyed by the Recorrentes row number (Json keys are strings)
  next: z.record(z.string(), z.array(nextOccurrenceSchema)),
})

const createdSchema = z.array(z.object({ id: z.string(), name: z.string() }))
export const importResultSchema = z.object({ recurring: createdSchema, os: createdSchema })

export type ImportIdParams = z.infer<typeof importIdParamsSchema>
