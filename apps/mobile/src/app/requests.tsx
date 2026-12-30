import { useEffect } from 'react'
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { shortDate } from '@/lib/format'
import { fileSize } from '@/lib/processes'
import { useCompany } from '@/lib/queries'
import { addFile, filesOf, isAttached, isRequestOpen, useCancelRequest, useRequests, useSendAttachment, type ClientRequest, type RequestStatus } from '@/lib/requests'
import { useSession } from '@/lib/session'
import { dropUpload, useUploads } from '@/lib/uploads'
import { openFile } from '@/ui/AskedDocument'
import { ChosenFile } from '@/ui/ChosenFile'
import { BackButton, Button, Card, Notice, Tag, Title, Txt, type Tone } from '@/ui/kit'
import { PickFile } from '@/ui/PickFile'
import { ClosedNotice } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

// Same words as the portal, except the one that waits for the person
const STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Em análise', tone: 'warning' },
  APPROVED: { label: 'Aprovada', tone: 'success' },
  REJECTED: { label: 'Não aprovada', tone: 'danger' },
  CANCELLED: { label: 'Cancelada', tone: 'neutral' },
  NEEDS_INFO: { label: 'Aguardando sua resposta', tone: 'info' },
}

export default function Requests() {
  const { activeId, accounts } = useSession()
  const orgName = accounts.find((a) => a.id === activeId)?.orgName ?? ''
  return activeId ? <RequestsOf key={activeId} accountId={activeId} orgName={orgName} /> : null
}

function RequestsOf({ accountId, orgName }: { accountId: string; orgName: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const linked = useLocalSearchParams<{ request?: string | string[] }>().request
  const { query: companies, company } = useCompany(accountId)
  const requests = useRequests(accountId, company?.id)
  const failed = companies.error ?? requests.error
  const refresh = () => Promise.all([companies.refetch(), company && requests.refetch()])
  const pull = usePull(refresh)
  const all = requests.data ?? []
  // The one of the link comes first
  const sorted = [...all.filter((r) => r.id === linked), ...all.filter((r) => r.id !== linked)]

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView testID="requests" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 14 }} refreshControl={<RefreshControl {...pull} />}>
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/more'))} />
        <View>
          <Title>Solicitações</Title>
          {company && <Txt size={15} tone="muted">{company.name}</Txt>}
        </View>
        <ClosedNotice accountId={accountId} clientId={company?.id} />
        {company && !company.closed && <Button label="Nova solicitação" onPress={() => router.push('/new-request')} />}
        {failed && <><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={() => void refresh()} /></>}
        {!failed && companies.data?.length === 0 && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
        {!failed && !requests.data && companies.data?.length !== 0 && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
        {requests.data?.length === 0 && <Txt tone="muted">{company?.closed ? 'Nenhuma solicitação.' : 'Nenhuma solicitação ainda. Use o botão acima para pedir algo ao seu escritório.'}</Txt>}
        {company && sorted.map((r) => <Request key={r.id} accountId={accountId} orgName={orgName} clientId={company.id} closed={!!company.closed} request={r} readAt={requests.dataUpdatedAt} />)}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function Request({ accountId, orgName, clientId, closed, request: r, readAt }: { accountId: string; orgName: string; clientId: string; closed: boolean; request: ClientRequest; readAt: number }) {
  const router = useRouter()
  const uploads = useUploads(filesOf(accountId, r.id), useIsFocused())
  const send = useSendAttachment(accountId, clientId, r.id)
  const cancel = useCancelRequest(accountId, r.id)
  const open = isRequestOpen(r) && !closed
  const answers = r.status === 'NEEDS_INFO' && !closed
  const { label, tone } = STATUS[r.status]
  const boardId = r.status === 'CANCELLED' ? null : r.boardId

  // Already in the list
  const over = uploads.filter(([, u]) => !u.sending && (u.sentAt !== null ? readAt >= u.sentAt : u.tried && !!u.file && isAttached(r, u.file, u.before))).map(([key]) => key).join('\n')
  useEffect(() => { for (const key of over.split('\n')) if (key) dropUpload(key) }, [over])
  const waiting = uploads.filter(([key, u]) => u.sentAt === null && !over.split('\n').includes(key))

  const askToCancel = () => Alert.alert(`Cancelar "${r.title}"?`, 'O escritório deixa de analisar este pedido.', [
    { text: 'Voltar', style: 'cancel' },
    { text: 'Cancelar solicitação', style: 'destructive', onPress: () => cancel.send(undefined) },
  ])

  return (
    <Card>
      <View style={{ gap: 10, paddingVertical: 16 }}>
        <View style={{ gap: 6, alignItems: 'flex-start' }}>
          <Txt size={17} weight={700} accessibilityRole="header">{r.title}</Txt>
          <Tag tone={tone}>{label}</Tag>
        </View>
        {r.description && <Txt size={15}>{r.description}</Txt>}
        {r.status === 'REJECTED' && r.rejectionReason && <Txt size={15} tone="dangerText">{`Motivo: ${r.rejectionReason}`}</Txt>}
        {r.status === 'CANCELLED' && r.cancelledByType === 'USER' && r.cancellationReason && <Txt size={15} tone="muted">{`Cancelada pelo escritório: ${r.cancellationReason}`}</Txt>}
        <Txt size={14} tone="muted">Pedida em {shortDate(r.createdAt)}</Txt>
        {r.attachments.map((a) => (
          <View key={a.id}>
            <Txt size={14} tone="muted">{a.filename}, {fileSize(a.size)}</Txt>
            <Button kind="plain" align="start" label="Abrir" name={`Abrir ${a.filename}`} onPress={() => openFile(a.url)} />
          </View>
        ))}
        {waiting.map(([key, u]) => (
          <View key={key} style={{ gap: 10 }}>
            {u.file && (open || u.sending)
              ? <ChosenFile file={u.file} orgName={orgName} tried={u.tried} sending={u.sending} onSend={() => void send(key)} onGiveUp={() => dropUpload(key)} />
              : <><Notice>{`${u.name} não foi anexado.`}</Notice><Button kind="plain" label="Entendi" name={`Entendi, ${u.name}`} onPress={() => dropUpload(key)} /></>}
            {u.error && <Notice>{errorText(u.error)}</Notice>}
          </View>
        ))}
        {cancel.error && open && <Notice>{errorText(cancel.error)}</Notice>}
        <Button
          kind={answers ? 'primary' : 'outline'} label={answers ? 'Responder' : 'Conversa'} name={`${answers ? 'Responder em' : 'Conversa de'} ${r.title}`}
          onPress={() => router.push({ pathname: '/conversation/[id]', params: { id: r.id, kind: 'request', clientId } })}
        />
        {boardId && <Button kind="outline" label="Ver processo" name={`Ver o processo de ${r.title}`} onPress={() => router.push({ pathname: '/process/[id]', params: { id: boardId } })} />}
        {open && <PickFile kind="outline" label="Anexar arquivo" name={`Anexar arquivo em ${r.title}`} onPicked={(file) => addFile(filesOf(accountId, r.id), accountId, file, r.attachments.at(-1)?.createdAt ?? null)} />}
        {open && <Button kind="plain" label="Cancelar solicitação" name={`Cancelar ${r.title}`} busy={cancel.sending} onPress={askToCancel} />}
      </View>
    </Card>
  )
}
