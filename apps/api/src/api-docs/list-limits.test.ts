import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ROUTE_DOCS } from '@/api-docs/catalog'

// Every list a request may carry has a ceiling: without one, a single call can ask for unbounded work
function unlimitedLists(schema: z.ZodTypeAny, path = ''): string[] {
  if (schema instanceof z.ZodArray) return [...(schema._def.maxLength ? [] : [path]), ...unlimitedLists(schema.element, `${path}[]`)]
  if (schema instanceof z.ZodObject) return Object.entries(schema.shape as z.ZodRawShape).flatMap(([k, v]) => unlimitedLists(v, path ? `${path}.${k}` : k))
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return unlimitedLists(schema.unwrap(), path)
  if (schema instanceof z.ZodDefault) return unlimitedLists(schema.removeDefault(), path)
  if (schema instanceof z.ZodEffects) return unlimitedLists(schema.innerType(), path)
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) return [...schema.options].flatMap((o: z.ZodTypeAny) => unlimitedLists(o, path))
  if (schema instanceof z.ZodIntersection) return [...unlimitedLists(schema._def.left, path), ...unlimitedLists(schema._def.right, path)]
  return []
}

describe('request lists have a ceiling', () => {
  it('spots a list without one, however deep', () => {
    const schema = z.object({ a: z.array(z.string()).max(3), b: z.object({ c: z.array(z.string()).optional() }).transform((v) => v) })
    expect(unlimitedLists(schema)).toEqual(['b.c'])
  })

  it('every body of the API', () => {
    const found = Object.entries(ROUTE_DOCS).flatMap(([route, doc]) => (doc.body ? unlimitedLists(doc.body).map((p) => `${route}: ${p}`) : []))
    expect(found).toEqual([])
  })
})
