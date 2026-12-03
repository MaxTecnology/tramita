import { z } from 'zod'

export const addDocumentItemSchema = z.object({
  name: z.string().trim().min(1, 'Nome do documento obrigatório'),
})

export const addDeliverableSchema = addDocumentItemSchema.extend({
  requiresPayment: z.boolean().default(false),
})

export const reviewDocumentRequirementSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  rejectionReason: z.string().trim().min(1).optional(),
  // The file the reviewer saw: if the client replaced or removed it meanwhile, the review is refused
  attachmentId: z.string().cuid().optional(),
})

export type AddDocumentItemBody = z.infer<typeof addDocumentItemSchema>
export type ReviewDocumentRequirementBody = z.infer<typeof reviewDocumentRequirementSchema>
