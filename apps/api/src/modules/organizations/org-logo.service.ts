import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { deleteFile, getSignedDownloadUrl, uploadFile } from '@/lib/b2'
import { storageSafeName } from '@/lib/upload-policy'
import type { UploadedFile } from '@/lib/read-upload'

export const LOGO_MAX_BYTES = 1024 * 1024
// No SVG: it can carry scripts
export const LOGO_ACCEPT = {
  types: ['image/png', 'image/jpeg', 'image/webp'],
  message: 'Envie o logo em PNG, JPG ou WebP.',
} as const

async function findOffice(organizationId: string) {
  const office = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, slug: true, logoKey: true } })
  if (!office) throw new AppError(404, 'Escritório não encontrado')
  return office
}

// How the office presents itself to its clients: the logo, or only the name
export async function getOfficeIdentity(organizationId: string): Promise<{ name: string; logoUrl: string | null }> {
  const { name, logoKey } = await findOffice(organizationId)
  return { name, logoUrl: logoKey ? await getSignedDownloadUrl(logoKey) : null }
}

// The office already has what it asked for: a file left behind in the storage is not its problem
async function removeOldFile(organizationId: string, key: string | null): Promise<void> {
  if (!key) return
  await deleteFile(key).catch((err: unknown) => logger.warn({ organizationId, storageKey: key, error: err instanceof Error ? err.name : 'unknown' }, 'Falha ao remover o logo antigo'))
}

export async function saveOfficeLogo(organizationId: string, file: UploadedFile) {
  const { slug, logoKey: old } = await findOffice(organizationId)
  const logoKey = `org-logos/${slug}/${Date.now()}-${storageSafeName(file.filename)}`
  await uploadFile(logoKey, file.buffer, file.mimeType)
  await prisma.organization.update({ where: { id: organizationId }, data: { logoKey } })
  if (old !== logoKey) await removeOldFile(organizationId, old)
  return getOfficeIdentity(organizationId)
}

export async function removeOfficeLogo(organizationId: string): Promise<void> {
  const { logoKey } = await findOffice(organizationId)
  await prisma.organization.update({ where: { id: organizationId }, data: { logoKey: null } })
  await removeOldFile(organizationId, logoKey)
}
