// The Markdown generator fills date fields without an example with the current time, so
// docs/api/llms.md changed on every `docs:api` run. A fixed example per format keeps the
// committed files stable; examples the routes already declare are kept.

export const EXAMPLE_DATE_TIME = '2026-01-15T12:00:00.000Z'
const [EXAMPLE_DATE, EXAMPLE_TIME] = EXAMPLE_DATE_TIME.split('T')
const EXAMPLE_BY_FORMAT: Record<string, string> = { 'date-time': EXAMPLE_DATE_TIME, date: EXAMPLE_DATE, time: EXAMPLE_TIME }

const hasExample = (node: Record<string, unknown>) => 'example' in node || 'examples' in node || 'default' in node

export function withFixedDateExamples(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withFixedDateExamples)
  if (value === null || typeof value !== 'object') return value
  const node = Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withFixedDateExamples(inner)]))
  const example = typeof node.format === 'string' ? EXAMPLE_BY_FORMAT[node.format] : undefined
  return example && !hasExample(node) ? { ...node, examples: [example] } : node
}
