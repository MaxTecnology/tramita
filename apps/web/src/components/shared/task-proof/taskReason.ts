import { askText } from '@/components/ui/app-dialogs'
import type { Task } from '@/types'

// Same limits the API checks (5 to 500 characters, after trim)
const REASON = { label: 'Motivo', placeholder: 'Ex.: tarefa gerada em duplicidade', minLength: 5, maxLength: 500 }

export function askDisregardReason(): Promise<string | null> {
  return askText({
    ...REASON,
    title: 'Desconsiderar tarefa',
    description: 'O motivo fica no histórico da tarefa. Só o administrador pode reconsiderá-la depois.',
    confirmLabel: 'Desconsiderar',
    danger: true,
  })
}

export function askReconsiderReason(): Promise<string | null> {
  return askText({
    ...REASON,
    title: 'Reconsiderar tarefa',
    description: 'A tarefa volta para onde estava antes de ser desconsiderada, sem aviso ao cliente. O motivo fica no histórico.',
    confirmLabel: 'Reconsiderar',
  })
}

// Disregarding and reconsidering always say why: asks the reason and hands it to the call.
// null when the person gives up (nothing is sent).
export async function withStatusReason<T>(
  from: Task['status'],
  to: Task['status'],
  call: (extra: { reason?: string }) => Promise<T>,
): Promise<T | null> {
  if (from === to) return call({})
  const ask = to === 'DISREGARDED' ? askDisregardReason : from === 'DISREGARDED' ? askReconsiderReason : null
  if (!ask) return call({})
  const reason = await ask()
  if (reason === null) return null
  return call({ reason })
}
