import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Check, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { mensagemDeErro } from '@/lib/utils'
import { toApiAmount, toInputAmount } from '@/lib/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

// Client marks a payment guide as paid: amount pre-filled with the guide's, optional proof.
export function MarkPaidForm({ protocolId, amount, onDone }: { protocolId: string; amount: string | null; onDone: () => void }) {
  const [valor, setValor] = useState(amount ? toInputAmount(amount) : '')
  const [proof, setProof] = useState<File | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const payMutation = useMutation({
    mutationFn: async (apiAmount: string): Promise<void> => {
      if (!proof) {
        await api.post(`/portal/protocols/${protocolId}/pay`, { amount: apiAmount })
        return
      }
      const form = new FormData()
      form.append('amount', apiAmount) // before the file: read from the same multipart stream
      form.append('file', proof)
      await api.post(`/portal/protocols/${protocolId}/pay`, form)
    },
    onSuccess: () => { toast.success('Guia marcada como paga'); onDone() },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao marcar como paga')),
  })

  function submit() {
    try {
      payMutation.mutate(toApiAmount(valor))
    } catch {
      setErro('Valor inválido — use o formato 1.234,56')
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }} className="flex flex-col gap-3.5">
      <div className="space-y-1.5">
        <Label htmlFor="paid-amount">Valor pago</Label>
        <Input
          id="paid-amount"
          value={valor}
          inputMode="decimal"
          aria-invalid={!!erro}
          aria-describedby={erro ? 'paid-error' : undefined}
          onChange={(e) => { setValor(e.target.value); setErro(null) }}
        />
        {erro && <p id="paid-error" role="alert" className="text-sm text-danger-text">{erro}</p>}
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">Comprovante (opcional)</p>
        {/* The browser's own picker speaks its own language: a button of ours instead */}
        <label className="flex min-w-0 cursor-pointer items-center gap-3 rounded-md focus-within:ring-2 focus-within:ring-accent">
          <span className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-border px-4 text-sm font-bold text-accent hover:bg-neutral-bg">
            <Paperclip size={16} aria-hidden /> Escolher arquivo
          </span>
          <span className="truncate text-sm text-muted-foreground">{proof?.name ?? 'Nenhum arquivo'}</span>
          <input type="file" aria-label="Comprovante (opcional)" accept="application/pdf,image/*" className="sr-only" onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
        </label>
      </div>
      <Button type="submit" disabled={payMutation.isPending} className="gap-2">
        {payMutation.isPending ? 'Enviando...' : <><Check size={18} aria-hidden /> Marcar como paga</>}
      </Button>
    </form>
  )
}
