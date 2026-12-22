import type { Prisma } from '@prisma/client'

// Plain JSON copy of a value built by the app (strings, numbers, booleans, nulls, arrays, objects),
// typed for a Prisma Json column. Reading back goes through the column's Zod schema, never a cast.
export function toJson(value: object): Prisma.InputJsonValue {
  const parsed: Prisma.InputJsonValue = JSON.parse(JSON.stringify(value))
  return parsed
}
