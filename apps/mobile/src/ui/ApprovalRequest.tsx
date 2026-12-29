import { useState } from 'react'
import { Alert, View } from 'react-native'
import { errorText } from '@/lib/api'
import { setDraft, useDraft } from '@/lib/drafts'
import { shortDate } from '@/lib/format'
import { useDecision, type Approval } from '@/lib/sending'
import { openFile } from '@/ui/AskedDocument'
import { Button, Field, Notice, Tag, Txt, type Tone } from '@/ui/kit'
import { useReadOnly } from '@/ui/ReadOnly'

const MAX_NOTE = 2000
const STATUS: Record<Approval['status'], { label: string; tone: Tone }> = {
  PENDING: { label: 'Aguardando sua aprovação', tone: 'warning' },
  APPROVED: { label: 'Aprovado', tone: 'success' },
  CHANGES_REQUESTED: { label: 'Ajuste pedido', tone: 'danger' },
  CLOSED_BY_OFFICE: { label: 'Fechado pelo escritório', tone: 'neutral' },
}

export function ApprovalRequest({ accountId, approval: a }: { accountId: string; approval: Approval }) {
  const decision = useDecision(accountId, a.id)
  const draft = `${accountId}/${a.id}`
  const typed = useDraft(draft)
  const asking = typed !== null
  const note = typed ?? ''
  const [missing, setMissing] = useState(false)
  const readOnly = useReadOnly()
  const open = a.status === 'PENDING' && !a.taskClosed && !readOnly
  const { label, tone } = a.status === 'PENDING' && readOnly ? { label: 'Sem resposta', tone: 'neutral' as const } : STATUS[a.status]
  const by = a.decidedByName ? ` por ${a.decidedByName}` : ''
  const approve = () => Alert.alert(`Aprovar "${a.title}"?`, 'O escritório recebe a sua aprovação e segue com o trabalho.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Aprovar', onPress: () => decision.send(null) },
  ])
  const askChanges = () => {
    setMissing(!note.trim())
    if (note.trim()) decision.send(note.trim())
  }

  return (
    <View style={{ gap: 10, paddingVertical: 14 }}>
      <View style={{ gap: 6, alignItems: 'flex-start' }}>
        <Txt weight={700}>{a.title}</Txt>
        <Tag tone={tone}>{label}</Tag>
      </View>
      {a.message && <Txt size={15}>{a.message}</Txt>}
      <View>
        <Txt size={14} tone="muted">{a.fileName}</Txt>
        <Button kind="plain" align="start" label="Abrir" name={`Abrir ${a.fileName}`} onPress={() => openFile(a.fileUrl)} />
      </View>
      {a.status !== 'PENDING' && a.decidedAt && <Txt size={14} tone="muted">{`${label}${a.status === 'CLOSED_BY_OFFICE' ? '' : by} em ${shortDate(a.decidedAt)}`}</Txt>}
      {a.decisionNote && <Txt size={15}>{a.decisionNote}</Txt>}
      {a.status === 'PENDING' && a.taskClosed && <Txt size={14} tone="muted">A tarefa foi encerrada pelo escritório, não é mais preciso responder.</Txt>}
      {open && decision.error && <Notice>{errorText(decision.error)}</Notice>}
      {open && !asking && (
        <>
          <Button label="Aprovar" name={`Aprovar ${a.title}`} busy={decision.sending} onPress={approve} />
          {!decision.sending && <Button kind="plain" label="Pedir ajuste" name={`Pedir ajuste em ${a.title}`} onPress={() => { decision.forget(); setDraft(draft, '') }} />}
        </>
      )}
      {open && asking && (
        <>
          <Field label="O que precisa ser ajustado" value={note} onChangeText={(text) => { setDraft(draft, text); setMissing(false) }} multiline maxLength={MAX_NOTE} />
          {missing && <Notice>Diga o que precisa ser ajustado.</Notice>}
          <Button label="Enviar pedido de ajuste" busy={decision.sending} onPress={askChanges} />
          {!decision.sending && <Button kind="plain" label="Cancelar" onPress={() => { decision.forget(); setDraft(draft, null) }} />}
        </>
      )}
    </View>
  )
}
