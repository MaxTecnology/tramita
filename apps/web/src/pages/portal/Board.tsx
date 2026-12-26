import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { ArrowLeft, Search } from 'lucide-react'
import { useBoardStream } from '@/hooks/useBoardStream'
import { TaskDrawer } from '@/components/portal/TaskDrawer'
import { CLIENT_STATUS_LABEL, STATUS_COLOR } from '@/components/shared/TaskDrawer'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { formatDateOnlyUTC, isPastDateOnlyUTC } from '@/lib/dates'
import type { Board, Task } from '@/types'
import { useLinkedItem } from '@/hooks/useLinkedItem'
import { LoadError, isNotFound } from '@/components/ui/load-error'

const PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Baixa',
  MEDIUM: 'Média',
  HIGH: 'Alta',
  URGENT: 'Urgente',
}

export default function PortalBoard() {
  const { boardId } = useParams<{ boardId: string }>()
  useBoardStream(boardId)
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)
  const [titleSearch, setTitleSearch] = useState('')
  const { user } = useAuth()
  const [linkedTaskId, setLinkedTaskId] = useState<string | null>(null)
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

  const tasks = board.columns.flatMap((c) => c.tasks).filter((t) => t.status !== 'DISREGARDED')
  const maxPos = board.columns.length - 1
  const progress = tasks.length === 0 || maxPos <= 0
    ? 0
    : Math.round(
        tasks.reduce((acc, t) => {
          const col = board.columns.find((c) => c.id === t.columnId)
          return acc + (col?.position ?? 0) / maxPos
        }, 0) / tasks.length * 100,
      )

  const filteredColumns = board.columns.map((col) => ({
    ...col,
    tasks: titleSearch.trim()
      ? col.tasks.filter((t) =>
          t.title.toLowerCase().includes(titleSearch.toLowerCase()),
        )
      : col.tasks,
  }))

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-surface">
        <Link to="/portal/board" aria-label="Voltar para processos" className="text-muted-foreground hover:text-foreground">
          <ArrowLeft size={18} />
        </Link>
        <div className="flex-1">
          <h1 className="text-lg font-semibold text-foreground">{board.title}</h1>
          <div className="flex items-center gap-3 mt-1">
            <div className="flex-1 h-1.5 bg-neutral-bg rounded-full overflow-hidden">
              <div
                className={cn('h-full rounded-full transition-all', progress >= 80 ? 'bg-success-text' : 'bg-accent')}
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="text-xs text-muted-foreground flex-shrink-0">{progress}% concluído</span>
          </div>
        </div>
      </div>

      {/* Title search */}
      <div className="px-4 md:px-6 py-2 border-b border-border bg-surface">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar por título..."
            value={titleSearch}
            onChange={(e) => setTitleSearch(e.target.value)}
            className="w-full h-8 rounded-md border border-border bg-surface text-foreground pl-8 pr-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto md:overflow-x-auto p-4 md:p-6">
        <div className="flex flex-col md:flex-row gap-4 md:h-full">
          {filteredColumns.map((column) => (
            <div key={column.id} className="w-full md:flex-shrink-0 md:w-64">
              <div
                className="flex items-center justify-between mb-3 pb-2 border-b-2"
                style={{ borderBottomColor: column.color ?? '#e5e7eb' }}
              >
                <h3 className="text-sm font-semibold text-foreground">{column.title}</h3>
                <span className="text-xs text-muted-foreground bg-neutral-bg rounded-full px-2 py-0.5">
                  {column.tasks.length}
                </span>
              </div>

              <div className="flex flex-col gap-2">
                {column.tasks.map((task) => {
                  const isOverdue =
                    task.dueDate !== null &&
                    task.status !== 'DONE' &&
                    isPastDateOnlyUTC(task.dueDate)

                  return (
                    <div
                      key={task.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Abrir tarefa: ${task.title}`}
                      onClick={() => setSelectedTask(task)}
                      onKeyDown={(e) => e.key === 'Enter' && setSelectedTask(task)}
                      className={cn(
                        'bg-surface rounded-lg p-3 shadow-sm border cursor-pointer hover:shadow-md transition-shadow',
                        isOverdue ? 'border-danger-text/60' : 'border-border',
                      )}
                    >
                      <p className="text-sm font-medium text-foreground line-clamp-2">{task.title}</p>
                      <div className="flex items-center gap-2 mt-2 flex-wrap">
                        {task.status !== 'OPEN' && (
                          <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full', STATUS_COLOR[task.status])}>
                            {CLIENT_STATUS_LABEL[task.status]}
                          </span>
                        )}
                        <span className={cn(
                          'text-xs font-medium px-2 py-0.5 rounded-full',
                          ({
                            LOW: 'bg-neutral-bg text-muted-foreground',
                            MEDIUM: 'bg-info-bg text-info-text',
                            HIGH: 'bg-warning-bg text-warning-text',
                            URGENT: 'bg-danger-bg text-danger-text',
                          } as Record<string, string>)[task.priority] ?? 'bg-neutral-bg text-muted-foreground',
                        )}>
                          {PRIORITY_LABELS[task.priority] ?? task.priority}
                        </span>
                        {task.dueDate && (
                          <span className={cn('text-xs', isOverdue ? 'text-danger-text font-medium' : 'text-muted-foreground')}>
                            {isOverdue ? '⚠ ' : ''}{formatDateOnlyUTC(task.dueDate)}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {selectedTask && (
        <TaskDrawer
          task={selectedTask}
          currentUserId={user?.id ?? ''}
          role="CLIENT"
          onClose={() => { setSelectedTask(null); clearLinkedTask() }}
        />
      )}
    </div>
  )
}
