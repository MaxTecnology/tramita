import { z } from 'zod'

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido')

// What to do with a task something already happened to. KEEP also takes one with nothing out of the update
export const MOVED_ACTIONS = ['ADJUST', 'REPLACE', 'KEEP'] as const

export const previewTaskUpdatesSchema = z.object({
  months: z.array(month).min(1, 'Escolha ao menos um mês').max(25),
  // None: every client with a task in these months
  clientIds: z.array(z.string().cuid()).min(1).max(10_000, 'Selecione até 10.000 clientes por vez').optional(),
  // Tasks from before the record of what the template gave: title, instructions and priority too
  overwriteText: z.boolean().default(false),
})

const choices = {
  // Of the preview the person saw: anything different since then is refused
  planHash: z.string().length(64),
  movedAction: z.enum(MOVED_ACTIONS),
  reason: z.string().trim().max(500, 'O motivo pode ter até 500 caracteres').optional(),
  notifyClients: z.boolean().default(false),
}

export const startTaskUpdatesSchema = previewTaskUpdatesSchema.extend({
  ...choices,
  perTask: z.array(z.object({ taskId: z.string().cuid(), action: z.enum(MOVED_ACTIONS) })).max(10_000).default([]),
})

export const previewTaskUpdateSchema = z.object({ overwriteText: z.boolean().default(false) })
export const applyTaskUpdateSchema = previewTaskUpdateSchema.extend(choices)

// What a batch keeps for the worker: the choices, and who made them, for the history and the audit trail
export const updateOptionsSchema = z.object({
  templateHash: z.string(),
  reason: z.string().optional(),
  overwriteText: z.boolean(),
  notifyClients: z.boolean(),
  actor: z.object({
    id: z.string(), type: z.literal('user'), role: z.string().optional(), ip: z.string().nullable().optional(), userAgent: z.string().nullable().optional(),
  }),
})
export type UpdateOptions = z.infer<typeof updateOptionsSchema>

export type MovedAction = (typeof MOVED_ACTIONS)[number]
export type PreviewTaskUpdatesBody = z.infer<typeof previewTaskUpdatesSchema>
export type StartTaskUpdatesBody = z.infer<typeof startTaskUpdatesSchema>
export type ApplyTaskUpdateBody = z.infer<typeof applyTaskUpdateSchema>
