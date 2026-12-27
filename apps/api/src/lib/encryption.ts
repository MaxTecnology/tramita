import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'

const TAG_BYTES = 16

export const isEncryptionKey = (value: string) => /^[0-9a-f]{64}$/i.test(value)

function getKey(): Buffer {
  const hex = process.env.ENCRYPTION_KEY ?? ''
  if (!isEncryptionKey(hex)) throw new Error('ENCRYPTION_KEY must be 64 hex chars (32 bytes)')
  return Buffer.from(hex, 'hex')
}

function encrypt(text: string): string {
  const key = getKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

function decrypt(encoded: string): string {
  const key = getKey()
  const parts = encoded.split(':')
  if (parts.length !== 3) throw new Error('Invalid encrypted value format')
  const [ivHex, tagHex, encHex] = parts
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'), { authTagLength: TAG_BYTES })
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  return decipher.update(Buffer.from(encHex, 'hex')).toString('utf8') + decipher.final('utf8')
}

// Marks what is encrypted, so a value saved before the encryption is still recognized; v1 leaves room to change the key
export const SEALED_PREFIX = 'enc:v1:'

// The server cannot read what it saved: its key changed or is missing. The message goes to the send
// history, read by the office
export class UnreadableSecretError extends Error {
  constructor() {
    super('Não enviado: o servidor não conseguiu ler o token salvo. Avise o suporte do Tramita')
    this.name = 'UnreadableSecretError'
  }
}

export const isSealed = (value: string) => value.startsWith(SEALED_PREFIX)

export const sealSecret = (secret: string) => SEALED_PREFIX + encrypt(secret)

export function openSecret(value: string): string {
  if (!isSealed(value)) return value
  try {
    return decrypt(value.slice(SEALED_PREFIX.length))
  } catch {
    throw new UnreadableSecretError()
  }
}
