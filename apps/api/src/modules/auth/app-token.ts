import { createHmac, createPrivateKey, hkdfSync, timingSafeEqual } from 'node:crypto'
import { privateKey } from '@/lib/jwt'

// Refresh token of the app: `<device>.<number>.<signature>`. The database keeps the numbers, never a token, and
// the same number always gives the same token (a retry gets the answer it lost). The key comes from the JWT
// private key itself, not from how the variable is written (the deploy panel may rewrite it): changing the key signs
// every phone out.
let key: { from: string; value: Buffer } | null = null
function signingKey(): Buffer {
  const from = privateKey()
  if (key?.from !== from) {
    const material = createPrivateKey(from).export({ type: 'pkcs8', format: 'der' })
    key = { from, value: Buffer.from(hkdfSync('sha256', material, '', 'tramita app refresh token', 32)) }
  }
  return key.value
}

const sign = (deviceId: string, generation: number) =>
  createHmac('sha256', signingKey()).update(`${deviceId}.${generation}`).digest('base64url')

export const appToken = (deviceId: string, generation: number) => `${deviceId}.${generation}.${sign(deviceId, generation)}`

export interface AppTokenContent {
  deviceId: string
  generation: number
}

// The device, if the phone may still be holding this token: the one in force or the one it replaced
export const heldBy = ({ deviceId, generation }: AppTokenContent) => ({
  id: deviceId, OR: [{ generation }, { previousGeneration: generation }],
})

// null: not one of ours
export function readAppToken(token: string): AppTokenContent | null {
  const match = /^([a-z0-9]{20,40})\.([1-9]\d{0,8})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!match) return null
  const [, deviceId, number, signature] = match
  const generation = Number(number)
  return timingSafeEqual(Buffer.from(signature), Buffer.from(sign(deviceId, generation))) ? { deviceId, generation } : null
}
