import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useBoardStream } from '@/hooks/useBoardStream'
import { TaskDrawer } from '@/components/portal/TaskDrawer'
import { CLIENT_STATUS_LABEL, CLIENT_WAITING_LABEL, PRIORITY_COLOR, PRIORITY_LABEL, STATUS_COLOR } from '@/components/shared/TaskDrawer'
import { PortalPage, portalField, ProgressBar } from '@/components/portal/ui'
import { processProgress } from '@/components/portal/data'
import { cn } from '@/lib/utils'
import { waitsForAnotherOS } from '@/lib/os'
import { formatDateOnlyUTC, isPastDateOnlyUTC } from '@/lib/dates'
import type { Board, Task } from '@/types'
import { useLinkedItem } from '@/hooks/useLinkedItem'
import { ReadOnly } from '@/components/shared/read-only'
import { usePortalClient } from './Layout'
import { LoadError, isNotFound } from '@/components/ui/load-error'

export default function PortalBoard() {
  const { boardId } = useParams<{ boardId: string }>()
  useBoardStream(boardId)
  const { clients } = usePortalClient()
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)
  const [titleSearch, setTitleSearch] = useState('')
  const [linkedTaskId, setLinkedTaskId] = useState<string | null>(null)
  // What waits for the client (document, approval) is answered in "Documentos"
  const initialTab = useSearchParams()[0].get('tab') === 'documents' ? 'documents' : undefined
  const clearLinkedTask = useLinkedItem('task', setLinkedTaskId)

  const boardQuery = useQuery<Board>({
    queryKey: ['portal-board', boardId],
    queryFn: () => api.get(`/boards/${boardId}`).then((r) => r.data),
    enabled: !!boardId,
  })
  const { data: board, isLoading } = boardQuery

  useEffect(() => {
    if (!linkedTaskId || !board) return
    const task = board.columns.flatMap((c) => c.tasks).find((t) => t.id === linkedTaskId)
    if (task) setSelectedTask(task)
    setLinkedTaskId(null)
  }, [linkedTaskId, board])

  if (isLoading) return <div className="p-8 text-muted-foreground">Carregando...</div>
  if (boardQuery.isLoadingError && !isNotFound(boardQuery.error)) return <LoadError what="o processo" query={boardQuery} />
  if (!board) return <div className="p-8 text-muted-foreground">Processo não encontrado.</div>

  const filteredColumns = board.columns.map((col) => ({
    ...col,
    tasks: titleSearch.trim()
      ? col.tasks.filter((t) =>
          t.title.toLowerCase().includes(titleSearch.toLowerCase()),
        )
      : col.tasks,
  }))

  // A link or a notice may open a process of a company that is not the one selected
  const readOnly = !!clients.find((c) => c.id === board.clientId)?.closed

  return (
    <ReadOnly value={readOnly}><PortalPage
      title={board.title}
      subtitle={board.dueDate ? `Prazo ${formatDateOnlyUTC(board.dueDate)}` : undefined}
      back={{ to: '/portal/board', label: 'Voltar para processos' }}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-5">
        <div className="flex-1"><ProgressBar value={processProgress(board)} /></div>
        <input
          type="search"
          aria-label="Buscar tarefa"
          placeholder="Buscar por título..."
          value={titleSearch}
          onChange={(e) => setTitleSearch(e.target.value)}
          className={cn(portalField, 'md:w-[300px]')}
        />
      </div>

      {/* Phone: one stage under the other; computer: side by side */}
      <div className="flex flex-col gap-5 md:-mx-8 md:flex-row md:gap-4 md:overflow-x-auto md:px-8 md:pb-3">
        {filteredColumns.map((column) => (
          <section key={column.id} className="flex w-full flex-col gap-2.5 md:w-64 md:shrink-0">
            <h2 className="flex items-center justify-between border-b-[3px] pb-2 text-sm font-bold text-muted-foreground" style={{ borderBottomColor: column.color ?? 'var(--color-border)' }}>
              {column.title}
              <span className="rounded-full bg-surface px-2.5 py-0.5 text-[13px]">{column.tasks.length}</span>
            </h2>
            {column.tasks.map((task) => {
              const isOverdue = task.dueDate !== null && task.status !== 'DONE' && task.status !== 'DISREGARDED' && isPastDateOnlyUTC(task.dueDate)
              return (
                <button
                  key={task.id}
                  type="button"
                  aria-label={`Abrir tarefa: ${task.title}`}
                  onClick={() => setSelectedTask(task)}
                  className="flex flex-col gap-2.5 rounded-[14px] border-2 border-transparent bg-surface p-3.5 text-left hover:border-accent focus-visible:border-accent focus-visible:outline-none"
                >
                  <span className="line-clamp-3 break-words text-[15px] font-bold text-foreground">{task.title}</span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {waitsForAnotherOS(task) ? (
                      <span className={cn('rounded-lg px-2.5 py-1 text-[13px] font-bold leading-4', STATUS_COLOR.OPEN)}>{CLIENT_WAITING_LABEL}</span>
                    ) : task.status !== 'OPEN' && (
                      <span className={cn('rounded-lg px-2.5 py-1 text-[13px] font-bold leading-4', STATUS_COLOR[task.status])}>{CLIENT_STATUS_LABEL[task.status]}</span>
                    )}
                    <span className={cn('rounded-lg px-2.5 py-1 text-[13px] font-bold leading-4', PRIORITY_COLOR[task.priority])}>{PRIORITY_LABEL[task.priority]}</span>
                    {task.dueDate && (
                      <span className={cn('text-[13px]', isOverdue ? 'font-bold text-danger-text' : 'text-muted-foreground')}>
                        {isOverdue && 'Venceu '}{formatDateOnlyUTC(task.dueDate).slice(0, 5)}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </section>
        ))}
      </div>

      {selectedTask && (
        <TaskDrawer
          key={`${selectedTask.id}-${initialTab ?? ''}`}
          initialTab={initialTab}
          task={selectedTask}
          // A message of the client belongs to the company
          currentUserId={board.clientId ?? ''}
          role="CLIENT"
          onClose={() => { setSelectedTask(null); clearLinkedTask() }}
        />
      )}
    </PortalPage></ReadOnly>
  )
}
