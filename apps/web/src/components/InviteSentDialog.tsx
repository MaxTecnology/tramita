import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { InviteDelivery } from '@/types'
import { useLinkValidity } from '@/lib/link-validity'

export interface InviteResult {
  email: string
  delivery: InviteDelivery
}

export function inviteChannelsLabel(d: InviteDelivery): string {
  return d.email && d.whatsapp ? 'e-mail e WhatsApp' : d.email ? 'e-mail' : 'WhatsApp'
}

// After inviting (or resending): where the link went and what to do if it does not arrive
// ifMissing: what to do if the link does not arrive or expires (defaults to resending from the list)
export function InviteSentDialog({ result, onClose, ifMissing }: { result: InviteResult | null; onClose: () => void; ifMissing?: string }) {
  const sent = !!result && (result.delivery.email || result.delivery.whatsapp)
  const linkValidity = useLinkValidity()
  return (
    <Dialog open={!!result} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{sent ? 'Convite enviado' : 'O convite não saiu'}</DialogTitle>
        </DialogHeader>
        {result && (
          <div className="space-y-3 text-sm text-muted-foreground">
            {sent ? (
              <>
                <p>
                  Enviamos {result.delivery.email ? <>para <strong className="font-medium text-foreground">{result.email}</strong> </> : null}por {inviteChannelsLabel(result.delivery)} um
                  link para a pessoa criar a própria senha.
                </p>
                {!result.delivery.email && (
                  <p className="text-warning-text">O e-mail não saiu agora — confira se o endereço está certo.</p>
                )}
                <p>O link vale por {linkValidity.invite} e só funciona uma vez. {ifMissing ?? 'Se não chegar, confira o e-mail cadastrado e use “Reenviar convite”.'}</p>
              </>
            ) : (
              <p>
                O cadastro foi salvo, mas a mensagem para <strong className="font-medium text-foreground">{result.email}</strong> não
                pôde ser enviada agora. {ifMissing ?? 'Tente “Reenviar convite” daqui a pouco ou gere uma senha provisória.'}
              </p>
            )}
            <div className="flex justify-end pt-1">
              <Button onClick={onClose}>Concluir</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
