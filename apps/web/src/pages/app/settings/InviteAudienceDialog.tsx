import { useMemo, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Send } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { mensagemDeErro } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ChoiceGroup } from '@/components/ui/choice-group'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import type { ClientUser, InviteRunAnswer, InviteRunPreview } from '@/types'
import { contacts, endLabel, momentLabel, runAnswerText } from './inviteRunText'

function forecast(p: InviteRunPreview): string {
  if (p.paused) return 'O envio está pausado: eles entram na fila e recebem quando você continuar.'
  if (!p.startsAt || !p.endsAt) return ''
  const starts = new Date(p.startsAt).getTime() <= Date.now() + 60_000 ? 'Começa agora' : `Começa ${momentLabel(p.startsAt)}`
  return `${starts} e ${endLabel(p.endsAt, undefined, p.startsAt)}. Os convites saem em dias úteis, das 9h às 18h.`
}

// Who gets the invite: everyone still without one, or the contacts of the chosen clients
export function InviteAudienceDialog({ waiting, onClose }: { waiting: ClientUser[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [mode, setMode] = useState<'all' | 'clients'>('all')
  const [chosen, setChosen] = useState<string[]>([])
  const [search, setSearch] = useState('')

  const clients = useMemo(() => {
    const map = new Map<string, { id: string; name: string; people: Set<string> }>()
    for (const u of waiting) for (const { client } of u.accesses) {
      if (client.isActive === false) continue
      const entry = map.get(client.id) ?? { id: client.id, name: client.name, people: new Set<string>() }
      entry.people.add(u.id)
      map.set(client.id, entry)
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }, [waiting])
  const shown = clients.filter((c) => c.name.toLowerCase().includes(search.toLowerCase().trim()))

  const body = mode === 'all' ? {} : { clientIds: chosen }
  const ready = mode === 'all' || chosen.length > 0
  const preview = useQuery({
    queryKey: ['invite-preview', mode, chosen],
    queryFn: () => api.post<InviteRunPreview>('/client-users/invites/runs/preview', body).then((r) => r.data),
    enabled: ready,
    placeholderData: keepPreviousData,
    // The answer depends on the clock and on who was invited meanwhile
    gcTime: 0,
  })
  const people = ready && !preview.isPlaceholderData ? preview.data?.people : undefined

  const send = useMutation({
    mutationFn: () => api.post<InviteRunAnswer>('/client-users/invites/runs', body).then((r) => r.data),
    onSuccess: (answer) => {
      toast.success(runAnswerText(answer))
      qc.setQueryData(['invite-run'], answer.run)
      void qc.invalidateQueries({ queryKey: ['client-users'] })
      onClose()
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível enviar os convites')),
  })

  const toggle = (id: string) => setChosen((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Enviar convites</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <ChoiceGroup
            label="Quem recebe" value={mode} onChange={setMode}
            options={[{ value: 'all', label: 'Todos sem convite' }, { value: 'clients', label: 'Escolher clientes' }]}
          />
          {mode === 'clients' && (
            <div>
              <SearchField label="Buscar clientes" value={search} onChange={setSearch} placeholder="Buscar cliente" />
              <ul aria-label="Clientes com contatos sem convite" className="mt-2 max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
                {shown.map((c) => (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-neutral-bg">
                      <input
                        type="checkbox" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)}
                        className="h-4 w-4 flex-shrink-0 rounded border-border accent-[var(--color-accent)]"
                      />
                      <span className="min-w-0 flex-1 truncate text-foreground">{c.name}</span>
                      <span className="flex-shrink-0 text-xs text-muted-foreground">{contacts(c.people.size)}</span>
                    </label>
                  </li>
                ))}
                {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Nenhum cliente encontrado.</li>}
              </ul>
            </div>
          )}
          <p aria-live="polite" className="min-h-10 text-sm text-muted-foreground">
            {!ready ? 'Marque ao menos um cliente.'
              : preview.isError ? 'Não foi possível calcular a previsão. Tente de novo.'
              : preview.data?.people === 0 ? 'Ninguém a convidar: todos já receberam ou já estão no envio.'
              : preview.data && forecast(preview.data)}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Voltar</Button>
            <Button className="gap-1.5" disabled={!people || send.isPending} onClick={() => send.mutate()}>
              <Send size={16} aria-hidden /> {people ? `Enviar para ${contacts(people)}` : 'Enviar'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
