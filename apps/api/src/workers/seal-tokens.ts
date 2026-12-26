import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { openSecret, SEALED_PREFIX, sealSecret, UnreadableSecretError } from '@/lib/encryption'

// WhatsApp tokens saved before the encryption existed: encrypted when the worker starts. Until then they
// are still read as they are (openSecret), so a failure here stops nothing and is tried at the next start.
export async function sealSavedTokens(): Promise<number> {
  try {
    const plain = await prisma.notificationConfig.findMany({
      where: { AND: [{ maximizebotToken: { not: null } }, { maximizebotToken: { not: '' } }, { NOT: { maximizebotToken: { startsWith: SEALED_PREFIX } } }] },
      select: { id: true, maximizebotToken: true },
    })
    let sealed = 0
    for (const { id, maximizebotToken } of plain) {
      // Only if the office did not change it meanwhile
      const { count } = await prisma.notificationConfig.updateMany({
        where: { id, maximizebotToken },
        data: { maximizebotToken: sealSecret(maximizebotToken!) },
      })
      sealed += count
    }
    const saved = await prisma.notificationConfig.findMany({ where: { maximizebotToken: { startsWith: SEALED_PREFIX } }, select: { maximizebotToken: true } })
    const unreadable = saved.filter((c) => !opens(c.maximizebotToken!)).length
    if (unreadable > 0) logger.error({ unreadable }, 'saved WhatsApp tokens unreadable: ENCRYPTION_KEY is not the one they were saved with')
    if (sealed > 0) logger.info({ sealed }, 'saved WhatsApp tokens encrypted')
    return sealed
  } catch (err) {
    logger.error({ error: err instanceof Error ? err.name : 'unknown' }, 'saved WhatsApp tokens not all encrypted: check ENCRYPTION_KEY and the database')
    return 0
  }
}

function opens(token: string): boolean {
  try {
    openSecret(token)
    return true
  } catch (err) {
    if (err instanceof UnreadableSecretError) return false
    throw err
  }
}
