import type { FastifyRequest } from 'fastify'
import type { MultipartFile } from '@fastify/multipart'
import { AppError } from '@/errors/AppError'
import { resolveUploadMimeType, UPLOAD_TYPE_NOT_ALLOWED, contentMatchesType, UPLOAD_CONTENT_MISMATCH } from './upload-policy'
import { withoutImageMetadata } from './image-metadata'
import { isPartLimitError, TOO_MANY_PARTS } from './multipart-limits'

export const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export interface UploadedFile {
  filename: string
  mimeType: string
  // As it was sent: the app compares it to know whether a file whose answer was lost had arrived
  size: number
  buffer: Buffer
}

interface ReadUploadOptions {
  maxBytes?: number
  optional?: boolean
  // Narrower than the general policy, with its own message
  accept?: { types: readonly string[]; message: string }
}

function limitLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))}MB` : `${Math.round(bytes / 1024)}KB`
}

// The file went over the route's size limit (not the part limits, which have their own message)
export function isFileTooLarge(err: unknown): boolean {
  const e = err as { statusCode?: number; code?: string }
  // The part limits are 413 too, with their own message (multipart-limits)
  return !isPartLimitError(err) && (e?.statusCode === 413 || e?.code === 'FST_REQ_FILE_TOO_LARGE')
}

// Reads the single file of a multipart request applying the upload policy (allowlisted extension,
// size limit, pt-BR errors). `file` is returned so callers can read the text fields sent before it.
// The size limit must match the one the route registered @fastify/multipart with.
export async function readUpload(
  request: FastifyRequest,
  opts: ReadUploadOptions & { optional: true },
): Promise<{ file: MultipartFile; upload: UploadedFile } | null>
export async function readUpload(
  request: FastifyRequest,
  opts?: ReadUploadOptions,
): Promise<{ file: MultipartFile; upload: UploadedFile }>
export async function readUpload(request: FastifyRequest, opts: ReadUploadOptions = {}) {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES
  const tooLarge = () => new AppError(413, `Arquivo excede o limite de ${limitLabel(maxBytes)}`)

  let file: MultipartFile | undefined
  try {
    file = await request.file()
  } catch (err) {
    if (isPartLimitError(err)) throw new AppError(413, TOO_MANY_PARTS)
    if (isFileTooLarge(err)) throw tooLarge()
    throw err
  }
  if (!file) {
    if (opts.optional) return null
    throw new AppError(400, 'Nenhum arquivo enviado')
  }

  const mimeType = resolveUploadMimeType(file.filename)
  if (!mimeType || (opts.accept && !opts.accept.types.includes(mimeType))) {
    await file.toBuffer().catch(() => {}) // drain the stream before answering
    throw new AppError(422, opts.accept?.message ?? UPLOAD_TYPE_NOT_ALLOWED)
  }

  let buffer: Buffer
  try {
    // toBuffer() is where @fastify/multipart actually throws the size overflow
    buffer = await file.toBuffer()
  } catch (err) {
    if (isFileTooLarge(err)) throw tooLarge()
    throw err
  }
  if (buffer.length > maxBytes) throw tooLarge()
  if (!contentMatchesType(mimeType, buffer)) throw new AppError(422, UPLOAD_CONTENT_MISMATCH)

  // Nobody asked to tell the office (or the client) where a photo was taken
  return { file, upload: { filename: file.filename, mimeType, size: buffer.length, buffer: withoutImageMetadata(mimeType, buffer) } }
}
