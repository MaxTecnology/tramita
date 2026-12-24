import { z } from 'zod'
import { Priority, type Prisma } from '@prisma/client'

// What the template gave a task, kept with it: the only way to tell a person's edit from a template that changed.

const schema = z.object({
  title: z.string(),
  description: z.string().nullable(),
  priority: z.nativeEnum(Priority),
  // Names of the documents asked from the client and delivered by the office
  requests: z.array(z.string()),
  deliveries: z.array(z.string()),
})
export type ModelSnapshot = z.infer<typeof schema>

export function snapshotOf(t: {
  title: string; description: string | null; priority: Priority; documentRequests: { name: string }[]; documentDeliveries: { name: string }[]
}): ModelSnapshot {
  return {
    title: t.title, description: t.description, priority: t.priority,
    requests: t.documentRequests.map((d) => d.name), deliveries: t.documentDeliveries.map((d) => d.name),
  }
}

// Null: the task was created before this was kept
export function readSnapshot(value: Prisma.JsonValue): ModelSnapshot | null {
  const read = schema.safeParse(value)
  return read.success ? read.data : null
}
