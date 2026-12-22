import { describe, it, expect } from 'vitest'
import { withFixedDateExamples, EXAMPLE_DATE_TIME } from '@/api-docs/date-examples'

describe('exemplos de data fixos na documentação gerada', () => {
  it('gives date, date-time and time fields a fixed example, so llms.md does not change on every run', () => {
    const spec = {
      paths: {
        '/tasks': {
          post: {
            requestBody: { content: { 'application/json': { schema: { type: 'object', properties: {
              dueDate: { type: 'string', format: 'date-time' },
              day: { type: 'string', format: 'date' },
              at: { type: 'string', format: 'time' },
              list: { type: 'array', items: { type: 'string', format: 'date-time' } },
              maybe: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
            } } } } },
          },
        },
      },
    }
    const out = withFixedDateExamples(spec) as typeof spec
    const props = out.paths['/tasks'].post.requestBody.content['application/json'].schema.properties
    expect(props.dueDate).toEqual({ type: 'string', format: 'date-time', examples: [EXAMPLE_DATE_TIME] })
    expect(props.day).toEqual({ type: 'string', format: 'date', examples: ['2026-01-15'] })
    expect(props.at).toEqual({ type: 'string', format: 'time', examples: ['12:00:00.000Z'] })
    expect(props.list.items).toEqual({ type: 'string', format: 'date-time', examples: [EXAMPLE_DATE_TIME] })
    expect(props.maybe.anyOf[0]).toEqual({ type: 'string', format: 'date-time', examples: [EXAMPLE_DATE_TIME] })
  })

  it('keeps an example, examples or default the route already declares, and does not touch the input', () => {
    const spec = { a: { type: 'string', format: 'date-time', example: '2030-01-01T00:00:00.000Z' }, b: { format: 'date', default: '2030-02-02' }, c: { type: 'string', format: 'date-time' } }
    const out = withFixedDateExamples(spec) as Record<string, Record<string, unknown>>
    expect(out.a).toEqual(spec.a)
    expect(out.b).toEqual(spec.b)
    expect(spec.c).toEqual({ type: 'string', format: 'date-time' })
  })
})
