import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { monthLabel } from '@/lib/recurring'
import { type LoadableQuery } from '@/components/ui/load-error'

// The office's one rule: every day X, what is due next month is created. No day until it loads: a default
// would read as the office's own
export function useGenerationDay(): { day: number | undefined; query: LoadableQuery } {
  const dataQuery = useQuery<{ day: number }>({
    queryKey: ['recurring-generation-rule'],
    queryFn: () => api.get('/recurring-templates/generation-rule').then((r) => r.data),
  })
  const { data } = dataQuery
  return { day: data?.day, query: dataQuery }
}

export interface RulePreview { months: string[]; tasks: number; firstUnopenedMonth: string }

export const previewRule = (change: Record<string, unknown>) =>
  api.post<RulePreview>('/recurring-templates/generation-rule/preview', change).then((r) => r.data)

// What to say before saving a change of the rule; null when nothing is created because of it
export function ruleChangeText(preview: RulePreview, { newPeriodicity = false } = {}): string | null {
  const parts: string[] = []
  if (newPeriodicity) parts.push(`A periodicidade nova vale para o que vence a partir de ${monthLabel(preview.firstUnopenedMonth)}. O que já foi gerado fica como está.`)
  if (preview.tasks > 0) {
    parts.push(`${preview.tasks === 1 ? '1 tarefa nasce' : `${preview.tasks} tarefas nascem`} na próxima conferência (todo dia, às 6h), com vencimento em ${preview.months.map(monthLabel).join(', ')}.`)
  }
  return parts.length > 0 ? parts.join(' ') : null
}
