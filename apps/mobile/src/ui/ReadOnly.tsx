import { createContext, useContext, type ReactNode } from 'react'
import { useIsClosed } from '@/lib/queries'
import { Notice } from '@/ui/kit'

// On for a company the office deactivated: the history is read, and nothing that changes it is offered
// (the API refuses it anyway)
const ReadOnlyContext = createContext(false)
export const useReadOnly = () => useContext(ReadOnlyContext)

// Around what belongs to one company. The company is the one of the item: a notice may open one of another
export function OfCompany({ accountId, clientId, children }: { accountId: string; clientId: string; children: ReactNode }) {
  return <ReadOnlyContext.Provider value={useIsClosed(accountId, clientId)}>{children}</ReadOnlyContext.Provider>
}

export function ClosedNotice({ accountId, clientId }: { accountId: string; clientId: string | undefined }) {
  const closed = useIsClosed(accountId, clientId)
  return closed ? <Notice tone="neutral">O escritório encerrou o atendimento desta empresa. Você pode consultar o histórico, mas não enviar nem mudar nada.</Notice> : null
}
