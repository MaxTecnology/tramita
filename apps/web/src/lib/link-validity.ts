import { useEffect, useState } from 'react'
import { api } from '@/lib/api'

// How long the invite and the reset link live comes from the API (it follows INVITE_LINK_TTL_HOURS /
// RESET_LINK_TTL_MINUTES): the screens never promise a time the link does not have. Until it answers,
// and if it cannot, they show the API's defaults.
const DEFAULTS = { inviteHours: 48, resetMinutes: 60 }
interface Validity { inviteHours: number; resetMinutes: number }
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
function parse(data: unknown): Validity {
  const d = (data ?? {}) as Partial<Record<keyof Validity, unknown>>
  return positive(d.inviteHours) && positive(d.resetMinutes) ? { inviteHours: d.inviteHours, resetMinutes: d.resetMinutes } : DEFAULTS
}

export const formatHours = (n: number) => `${n} ${n === 1 ? 'hora' : 'horas'}`
export const formatMinutes = (n: number) => `${n} ${n === 1 ? 'minuto' : 'minutos'}`

// Asked once per page load: the value only changes with a new deploy
let pending: Promise<Validity> | null = null
function load(): Promise<Validity> {
  pending ??= api.get('/auth/password/link-validity')
    .then((res) => parse(res.data))
    .catch(() => DEFAULTS)
  return pending
}
export function resetLinkValidityCache() { pending = null }

export function useLinkValidity(): { invite: string; reset: string } {
  const [validity, setValidity] = useState<Validity>(DEFAULTS)
  useEffect(() => {
    let alive = true
    void load().then((v) => { if (alive) setValidity(v) })
    return () => { alive = false }
  }, [])
  return { invite: formatHours(validity.inviteHours), reset: formatMinutes(validity.resetMinutes) }
}
