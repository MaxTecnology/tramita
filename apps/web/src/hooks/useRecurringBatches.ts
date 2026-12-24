import { isAxiosError } from 'axios'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { mensagemDeErro } from '@/lib/utils'
import type { RecurringBatch, RecurringBatchDetail, TaskUpdateChoice, TaskUpdatePreview } from '@/types'

const WATCH_MS = 2_000
// The most the API takes in one request
const SKIP_BLOCK = 2_000

// Everything a batch or a skip changes on the screens of recurring tasks
function useRefreshRecurring() {
  const qc = useQueryClient()
  return () => {
    for (const key of ['recurring-templates', 'recurring-assignments', 'recurring-assignments-all', 'recurring-generation-log', 'recurring-failed-generations', 'recurring-missing', 'recurring-by-client', 'recurring-batches']) {
      void qc.invalidateQueries({ queryKey: [key] })
    }
  }
}

export function useRecurringBatches() {
  return useQuery<RecurringBatch[]>({
    queryKey: ['recurring-batches'],
    queryFn: () => api.get('/recurring-templates/batches').then((r) => r.data),
    refetchInterval: ({ state }) => (state.data?.some((b) => b.status === 'RUNNING') ? WATCH_MS : false),
  })
}

// Watches one batch until it ends, then refreshes the lists behind it
export function useRecurringBatch(id: string | null) {
  const refresh = useRefreshRecurring()
  const query = useQuery<RecurringBatchDetail>({
    queryKey: ['recurring-batch', id],
    queryFn: () => api.get(`/recurring-templates/batches/${id}`).then((r) => r.data),
    enabled: !!id,
    refetchInterval: ({ state }) => (state.data?.status === 'DONE' ? false : WATCH_MS),
  })
  const ended = query.data?.status === 'DONE'
  const refreshed = useRef<string | null>(null)
  useEffect(() => {
    if (!ended || refreshed.current === id) return
    refreshed.current = id
    refresh()
  })
  return query
}

export interface BatchRequest {
  templateIds?: string[]
  clientIds?: string[]
  months: string[]
  link?: boolean
  includeSkipped?: boolean
}

export function useStartBatch(onStarted: (batchId: string) => void) {
  const refresh = useRefreshRecurring()
  return useMutation({
    mutationFn: (request: BatchRequest) => api.post<{ batchId: string }>('/recurring-templates/batches', request).then((r) => r.data),
    onSuccess: ({ batchId }) => { refresh(); onStarted(batchId) },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível gerar em lote')),
  })
}

// One task alone, or the ones of a recurrence in some due months (no clients: all of them)
export type TaskUpdateTarget = { taskId: string } | { templateId: string; clientIds?: string[] }
export interface TaskUpdateAnswer {
  planHash: string
  movedAction: TaskUpdateChoice
  perTask: { taskId: string; action: TaskUpdateChoice }[]
  reason?: string
  overwriteText: boolean
  notifyClients: boolean
}

const updateUrl = (t: TaskUpdateTarget) => ('taskId' in t ? `/tasks/${t.taskId}/model-update` : `/recurring-templates/${t.templateId}/task-updates`)
const updateScope = (t: TaskUpdateTarget, months: string[]) => ('taskId' in t ? {} : { months, ...(t.clientIds && { clientIds: t.clientIds }) })

export function useTaskUpdatePreview(target: TaskUpdateTarget, months: string[], overwriteText: boolean, enabled: boolean) {
  return useQuery<TaskUpdatePreview>({
    queryKey: ['task-update-preview', target, months, overwriteText],
    queryFn: () => api.post(`${updateUrl(target)}/preview`, { ...updateScope(target, months), overwriteText }).then((r) => r.data),
    enabled,
    placeholderData: keepPreviousData,
    // Every conversation or document changes it: never from an old answer, and never by itself under who is choosing
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

// Several: the id of the batch. One: null, it is already done
export function useStartTaskUpdate(target: TaskUpdateTarget, months: string[], on: { started: (batchId: string | null) => void; changed: () => void }) {
  const refresh = useRefreshRecurring()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ perTask, ...answer }: TaskUpdateAnswer) =>
      api.post<{ batchId?: string }>(updateUrl(target), { ...updateScope(target, months), ...answer, ...(!('taskId' in target) && { perTask }) }).then((r) => r.data),
    onSuccess: ({ batchId }) => {
      refresh()
      for (const key of ['board', 'tasks', 'task-history', 'task-actions', 'task-documents']) void qc.invalidateQueries({ queryKey: [key] })
      on.started(batchId ?? null)
    },
    onError: (err) => {
      toast.error(mensagemDeErro(err, 'Não foi possível atualizar'))
      if (isAxiosError(err) && err.response?.status === 409) on.changed()
    },
  })
}

export interface SkipRequest { templateId: string; items: { clientId: string; duePeriod: string }[] }

// "Dispensar": the automatic generation leaves these out; a person can still create them later
export function useSkipOccurrences() {
  const refresh = useRefreshRecurring()
  return useMutation({
    mutationFn: async ({ templateId, items }: SkipRequest) => {
      let skipped = 0
      // One block at a time; repeating after a failure is harmless, what was already skipped stays so
      for (let i = 0; i < items.length; i += SKIP_BLOCK) {
        const { data } = await api.post<{ skipped: number }>('/recurring-templates/occurrences/skip', { templateId, items: items.slice(i, i + SKIP_BLOCK) })
        skipped += data.skipped
      }
      return skipped
    },
    onSuccess: (skipped) => toast.success(skipped === 1 ? '1 geração dispensada' : `${skipped} gerações dispensadas`),
    onSettled: refresh,
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível dispensar')),
  })
}
