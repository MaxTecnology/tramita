import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { mensagemDeErro } from '@/lib/utils'
import { previewRule, ruleChangeText, useGenerationDay } from '@/hooks/useGenerationRule'
import { askConfirm } from '@/components/ui/app-dialogs'
import { Button } from '@/components/ui/button'
import { LoadError } from '@/components/ui/load-error'

// The one rule of the office. Changing the day may open months at once: said before saving.
export function OfficeRuleCard() {
  const qc = useQueryClient()
  const { day: saved, query: ruleQuery } = useGenerationDay()
  const [chosen, setChosen] = useState<number | null>(null)
  const day = chosen ?? saved

  const save = useMutation({
    mutationFn: async () => {
      const text = ruleChangeText(await previewRule({ day }))
      const ok = await askConfirm({
        title: `Gerar todo dia ${day}?`,
        description: text ?? 'Nenhuma tarefa nasce agora por causa dessa mudança.',
        confirmLabel: 'Mudar o dia',
      })
      if (!ok) return false
      await api.put('/recurring-templates/generation-rule', { day })
      return true
    },
    onSuccess: async (changed) => {
      if (!changed) return
      toast.success('Dia de geração alterado')
      await qc.invalidateQueries({ queryKey: ['recurring-generation-rule'] })
      void qc.invalidateQueries({ queryKey: ['recurring-missing'] })
      setChosen(null)
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível mudar o dia')),
  })

  // Never a default day in place of the office's own: it would read as the saved rule
  if (ruleQuery.isLoadingError) return <LoadError what="a regra de geração" query={ruleQuery} className="mb-4 rounded-lg border border-border bg-surface py-6" />
  if (ruleQuery.isPending) return <p className="mb-4 rounded-lg border border-border bg-surface py-6 text-center text-sm text-muted-foreground">Carregando...</p>

  return (
    <section aria-label="Regra de geração" className="mb-4 rounded-lg border border-border bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm text-foreground">
        <label htmlFor="generation-day">Todo dia</label>
        <select id="generation-day" value={day} onChange={(e) => setChosen(Number(e.target.value))} className="h-9 rounded-md border border-border bg-surface px-2 text-sm font-medium text-foreground">
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <span>gerar as tarefas que vencem no mês seguinte.</span>
        {day !== saved && (
          <span className="flex gap-2">
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>Salvar</Button>
            <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => setChosen(null)}>Cancelar</Button>
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Vale para todas. A partir desse dia, o Tramita confere toda manhã, às 6h, e gera o que faltar.</p>
    </section>
  )
}
