import type { Prisma } from '@prisma/client'

// "Enviar documentos" shows a task only when it has something for the client: a document request, a
// conversation or an approval. The notices use the same rule, so none of them opens an empty page
export const HAS_SOMETHING_FOR_CLIENT: Prisma.TaskWhereInput = {
  competence: { not: null },
  OR: [{ documentRequirements: { some: {} } }, { comments: { some: { deletedAt: null, isInternal: false } } }, { approvals: { some: {} } }],
}

// What waits for the client, the same on the home of the portal and in the reminder of the day before
export const UNPAID_GUIDE = { cancelledAt: null, requiresPayment: true, paidAt: null } satisfies Prisma.ProtocolWhereInput
export const DOCUMENT_TO_SEND = { status: { in: ['PENDING', 'REJECTED'] } } satisfies Prisma.TaskDocumentRequirementWhereInput
// A task the office concluded or disregarded asks for nothing more (the client upload is refused too)
export const TASK_ASKING_CLIENT = { status: { notIn: ['DONE', 'DISREGARDED'] }, visibleToClient: true } satisfies Prisma.TaskWhereInput
