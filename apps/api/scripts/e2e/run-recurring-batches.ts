import { prisma } from '@/lib/prisma'
import { processBatchSlice } from '@/modules/recurring-templates/batches.processor'

// No worker runs in the e2e: the spec calls this to create the tasks of the open batches.
if (!process.env.DATABASE_URL?.includes('tramita_test')) throw new Error('only for the test database')

for (const { id } of await prisma.recurringBatch.findMany({ where: { status: 'RUNNING' }, select: { id: true } })) {
  while (await processBatchSlice(id));
}
process.exit(0)
