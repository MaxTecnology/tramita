import type { Prisma } from '@prisma/client'

// "Enviar documentos" shows a task only when it has something for the client: a document request, a
// conversation or an approval. The notices use the same rule, so none of them opens an empty page
export const HAS_SOMETHING_FOR_CLIENT: Prisma.TaskWhereInput = {
  competence: { not: null },
  OR: [{ documentRequirements: { some: {} } }, { comments: { some: { deletedAt: null, isInternal: false } } }, { approvals: { some: {} } }],
}
