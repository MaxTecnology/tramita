// Reasons the API writes in Portuguese; the provider's own messages (technical, in English) are not shown
const READABLE = ['Sem confirmação do provedor', 'Não enviado:']

// What to say under a notice that has not arrived; null when the status says it all
export function notificationLogReason(log: { status: string; error?: string | null }): string | null {
  if (log.status === 'PENDING') return log.error ? 'Falha passageira: vamos tentar de novo' : null
  if (log.status !== 'FAILED' || !log.error) return null
  // The provider's detail comes in parentheses after ours
  return READABLE.some((r) => log.error!.startsWith(r)) ? log.error.replace(/ \(.*\)$/s, '') : null
}
