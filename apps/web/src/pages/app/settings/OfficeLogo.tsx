import { useState, type ChangeEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, mensagemDeErro } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { askConfirm } from '@/components/ui/app-dialogs'
import { LoadError } from '@/components/ui/load-error'
import { PageHeader, SETTINGS_BACK } from '@/components/ui/page-header'
import { OfficeMark } from '@/components/portal/ui'

const MAX_BYTES = 1024 * 1024
const KEY = ['office-logo']

interface OfficeIdentity { name: string; logoUrl: string | null }

// The logo the clients see in the portal; without one they see the name of the office
export default function OfficeLogo() {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const query = useQuery<OfficeIdentity>({ queryKey: KEY, queryFn: () => api.get('/org/logo').then((r) => r.data) })
  const office = query.data

  const send = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.post<OfficeIdentity>('/org/logo', form).then((r) => r.data)
    },
    onSuccess: (saved) => { qc.setQueryData(KEY, saved); toast.success('Logo salvo') },
    onError: (err) => setError(mensagemDeErro(err, 'Erro ao enviar o logo')),
  })
  const remove = useMutation({
    mutationFn: () => api.delete('/org/logo'),
    onSuccess: () => { qc.setQueryData<OfficeIdentity>(KEY, (o) => o && { ...o, logoUrl: null }); toast.success('Logo removido') },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao remover o logo')),
  })

  function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // the same file can be chosen again after an error
    if (!file) return
    if (file.size > MAX_BYTES) { setError('O logo pode ter até 1 MB.'); return }
    setError(null)
    send.mutate(file)
  }

  async function askRemove() {
    if (await askConfirm({ title: 'Remover o logo?', description: 'Seus clientes passam a ver o nome do escritório no portal.', confirmLabel: 'Remover logo', danger: true })) remove.mutate()
  }

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-2xl">
      <PageHeader back={SETTINGS_BACK} title="Logo do escritório" description="Seus clientes veem o logo no portal. Sem logo, aparece o nome do escritório." />
      {query.isLoadingError ? <LoadError what="o logo" query={query} /> : !office ? <p className="text-sm text-muted-foreground">Carregando...</p> : (
        <Card className="space-y-4 p-4">
          <div>
            <p className="mb-2 text-sm font-medium text-foreground">Como aparece no portal</p>
            <div className="flex min-h-24 items-center rounded-lg bg-band px-5 py-4"><OfficeMark name={office.name} logoUrl={office.logoUrl} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className={cn('inline-flex h-9 cursor-pointer items-center gap-2 rounded-md bg-button px-4 text-sm font-medium text-button-foreground hover:bg-button-hover focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2', send.isPending && 'pointer-events-none opacity-50')}>
              <Upload size={16} aria-hidden /> {send.isPending ? 'Enviando...' : office.logoUrl ? 'Trocar logo' : 'Enviar logo'}
              <input type="file" aria-label={office.logoUrl ? 'Trocar logo' : 'Enviar logo'} accept="image/png,image/jpeg,image/webp" disabled={send.isPending} onChange={choose} className="sr-only" />
            </label>
            {office.logoUrl && <Button variant="outline" disabled={remove.isPending} onClick={() => void askRemove()}>Remover logo</Button>}
          </div>
          {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
          <p className="text-sm text-muted-foreground">PNG, JPG ou WebP de até 1 MB. O melhor é um PNG com fundo transparente, na horizontal: ele aparece sobre branco.</p>
        </Card>
      )}
    </div>
  )
}
