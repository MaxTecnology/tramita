import { Alert, Linking, View } from 'react-native'
import { errorText } from '@/lib/api'
import { dateAndTime } from '@/lib/format'
import { useAsked, type Asked, type AskedStatus } from '@/lib/sending'
import { Button, Notice, Tag, Txt, type Tone } from '@/ui/kit'
import { PickFile } from '@/ui/PickFile'

// Same words as the portal
const STATUS: Record<AskedStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Pendente', tone: 'danger' },
  REJECTED: { label: 'Recusado', tone: 'danger' },
  UPLOADED: { label: 'Enviado, em conferência', tone: 'warning' },
  APPROVED: { label: 'Aprovado', tone: 'success' },
  NOT_APPLICABLE: { label: 'Nada a enviar', tone: 'success' },
}
export const openFile = (url: string) => { Linking.openURL(url).catch(() => Alert.alert('Não foi possível abrir o arquivo', 'Tente de novo.')) }

export function AskedDocument({ accountId, orgName, clientId, competence, asked, closed, readAt }: { accountId: string; orgName: string; clientId: string; competence: string; asked: Asked; closed: boolean; readAt: number }) {
  const { name, fileName, fileUrl } = asked
  const takes = !closed && (asked.status === 'PENDING' || asked.status === 'REJECTED' || (asked.status === 'UPLOADED' && asked.clientCanChange))
  const { file, sent, tried, sending, busy, error, choose, giveUp, send, remove, setNothing } = useAsked(accountId, clientId, competence, asked, takes, readAt)
  const status = sent ? 'UPLOADED' : asked.status
  const waiting = status === 'PENDING' || status === 'REJECTED'
  const { label, tone } = closed && waiting ? { label: 'Não precisa mais enviar', tone: 'neutral' as const } : STATUS[status]
  const canChange = status === 'UPLOADED' && asked.clientCanChange && !closed && !sent
  const sendLabel = status === 'REJECTED' && fileName ? 'Enviar outro arquivo' : 'Enviar arquivo'
  const askToRemove = () => Alert.alert(`Remover o arquivo "${fileName}"?`, 'O documento volta para pendente e o escritório vê que você removeu o arquivo. Depois é só enviar o certo.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Remover', style: 'destructive', onPress: remove },
  ])

  return (
    <View style={{ gap: 10, paddingVertical: 14 }}>
      <View style={{ gap: 6, alignItems: 'flex-start' }}>
        <Txt weight={700}>{name}</Txt>
        <Tag tone={tone}>{label}</Tag>
      </View>
      {status === 'REJECTED' && asked.rejectionReason && !closed && <Txt size={15} tone="dangerText">{asked.rejectionReason}</Txt>}
      {fileName && !sent && status !== 'NOT_APPLICABLE' && (
        <View>
          <Txt size={14} tone="muted">{fileName}{asked.uploadedAt ? `, ${dateAndTime(asked.uploadedAt)}` : ''}</Txt>
          {fileUrl && <Button kind="plain" align="start" label="Abrir" name={`Abrir ${fileName}`} onPress={() => openFile(fileUrl)} />}
        </View>
      )}
      {error && <Notice>{errorText(error)}</Notice>}
      {/* Seen before it goes: what, and to whom */}
      {file && (
        <>
          <View>
            <Txt size={14} weight={600}>Arquivo escolhido</Txt>
            <Txt size={15} tone="muted">{file.name}</Txt>
          </View>
          <Button label={tried && !sending ? 'Tentar de novo' : `Enviar para ${orgName}`} name={tried && !sending ? `Tentar de novo com ${file.name}` : undefined} busy={sending} onPress={() => void send()} />
          {!sending && <Button kind="plain" label="Desistir" name={`Desistir de ${file.name}`} onPress={giveUp} />}
        </>
      )}
      {waiting && !closed && !file && (
        <>
          <PickFile label={sendLabel} name={`${sendLabel} de ${name}`} busy={busy} onPicked={choose} />
          {!busy && <Button kind="plain" label="Nada a enviar" name={`Nada a enviar em ${name}`} onPress={() => setNothing(true)} />}
        </>
      )}
      {canChange && !file && (
        <>
          <PickFile label="Trocar arquivo" name={`Trocar o arquivo de ${name}`} kind="outline" busy={busy} onPicked={choose} />
          {!busy && <Button kind="plain" label="Remover" name={`Remover o arquivo de ${name}`} onPress={askToRemove} />}
        </>
      )}
      {status === 'UPLOADED' && !asked.clientCanChange && !closed && !sent && <Txt size={14} tone="muted">O escritório já está conferindo. Para trocar o arquivo, fale na conversa.</Txt>}
      {status === 'NOT_APPLICABLE' && !closed && <Button kind="plain" label="Desfazer" name={`Desfazer nada a enviar em ${name}`} busy={busy} onPress={() => setNothing(false)} />}
    </View>
  )
}
