import { Link } from 'react-router-dom'
import { ChevronRight, ClipboardList } from 'lucide-react'
import { formatDateOnlyUTC, isPastDateOnlyUTC } from '@/lib/dates'
import { LoadError } from '@/components/ui/load-error'
import { Empty, PortalPage, ProgressBar, Tag } from '@/components/portal/ui'
import { isProcessOpen, processProgress, processStage, usePortalProcesses } from '@/components/portal/data'
import { usePortalClient } from './Layout'

export default function PortalBoards() {
  const { clientId, clients } = usePortalClient()
  const boardsQuery = usePortalProcesses(clientId)
  const { data: boards } = boardsQuery
  const company = clients.find((c) => c.id === clientId)?.name

  return (
    <PortalPage title="Processos" subtitle={`O andamento do que o escritório faz para ${company ?? 'você'}`}>
      {boardsQuery.isLoadingError ? (
        <LoadError what="os processos" query={boardsQuery} />
      ) : !boards ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : boards.length === 0 ? (
        <Empty icon={<ClipboardList size={44} />} title="Nenhum processo encontrado">Seu escritório ainda não abriu processos para {company ?? 'você'}.</Empty>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
          {boards.map((board) => {
            // A finished process is not late, whatever its date
            const late = !!board.dueDate && isProcessOpen(board) && isPastDateOnlyUTC(board.dueDate)
            return (
              <Link
                key={board.id}
                to={`/portal/board/${board.id}`}
                className="flex flex-col gap-3.5 rounded-lg bg-surface p-5 hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <div className="flex items-start justify-between gap-3">
                  <h2 className="min-w-0 break-words text-[17px] font-bold text-foreground">{board.title}</h2>
                  <ChevronRight size={18} aria-hidden className="mt-1 shrink-0 text-muted-foreground" />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Tag tone="info">{processStage(board)}</Tag>
                  {board.dueDate && (
                    <span className={late ? 'text-sm font-bold text-danger-text' : 'text-sm text-muted-foreground'}>
                      {late ? 'Venceu em' : 'Prazo'} {formatDateOnlyUTC(board.dueDate)}
                    </span>
                  )}
                </div>
                <ProgressBar value={processProgress(board)} />
              </Link>
            )
          })}
        </div>
      )}
    </PortalPage>
  )
}
