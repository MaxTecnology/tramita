import type { FastifyMultipartOptions } from '@fastify/multipart'

// Every upload route takes one file and at most a few text fields: anything beyond that is refused
// while the body is parsed, before it costs memory
export const TOO_MANY_PARTS = 'Envie um arquivo por vez, só com os campos da tela.'
const MAX_FIELDS = 10

export function multipartOptions(fileSize: number): FastifyMultipartOptions {
  return { limits: { fileSize, files: 1, fields: MAX_FIELDS, parts: MAX_FIELDS + 1, fieldSize: 64 * 1024, headerPairs: 100 } }
}

const PART_LIMIT_CODES = new Set(['FST_PARTS_LIMIT', 'FST_FIELDS_LIMIT', 'FST_FILES_LIMIT'])

export function isPartLimitError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const code: unknown = Reflect.get(err, 'code')
  return typeof code === 'string' && PART_LIMIT_CODES.has(code)
}
