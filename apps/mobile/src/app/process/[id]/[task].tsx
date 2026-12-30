import { useState, type ReactNode } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, errorText } from '@/lib/api'
import { competenceOf, dateAndTime, daysUntil, fullDay } from '@/lib/format'
import {
  eventText, fileSize, isTaskOpen, paymentText, PRIORITY, purposeText, readAsked, TASK_STATUS, useAttachments, useProcess, useTaskDocuments, useTaskHistory, type ProcessDetail, type ProcessTask,
} from '@/lib/processes'
import { useSession } from '@/lib/session'
import { ApprovalRequest } from '@/ui/ApprovalRequest'
import { AskedDocument, openFile } from '@/ui/AskedDocument'
import { BackButton, Button, Card, Chip, Notice, Tag, Txt } from '@/ui/kit'
import { ClosedNotice, OfCompany } from '@/ui/ReadOnly'
import { Talk, useTalk } from '@/ui/Talk'
import { useColors } from '@/ui/theme'
import { useKeyboardOpen } from '@/ui/useKeyboardOpen'
import { usePull } from '@/ui/usePull'

export default function Task() {
  const { activeId, accounts } = useSession()
  const { id, task, tab } = useLocalSearchParams<{ id: string; task: string; tab?: string | string[] }>()
  if (!activeId) return null
  return <TaskScreen key={`${activeId}-${task}`} accountId={activeId} orgName={accounts.find((a) => a.id === activeId)?.orgName ?? ''} id={id} taskId={task} documents={tab === 'documents'} />
}

function TaskScreen({ accountId, orgName, id, taskId, documents }: { accountId: string; orgName: string; id: string; taskId: string; documents: boolean }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const board = useProcess(accountId, id)
  const gone = board.error instanceof ApiError && board.error.status === 404
  const task = gone ? undefined : board.data?.columns.flatMap((c) => c.tasks).find((t) => t.id === taskId)
  // It may be newer than the process on the phone: being asked for again, nobody knows yet
  const missing = !gone && !!board.data && !task
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={{ paddingHorizontal: 20, paddingTop: insets.top + 8 }}>
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace({ pathname: '/process/[id]', params: { id } }))} />
      </View>
      {(board.isPending || (missing && board.isFetching)) && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} style={{ marginTop: 24 }} />}
      {board.isError && !gone && <View style={{ padding: 20, gap: 12 }}><Notice>{errorText(board.error)}</Notice><Button label="Tentar de novo" onPress={() => void board.refetch()} /></View>}
      {(gone || (missing && !board.isFetching && !board.isError)) && <Txt tone="muted" style={{ padding: 20 }}>Esta tarefa não está mais disponível.</Txt>}
      {task && board.data && <OfCompany accountId={accountId} clientId={board.data.clientId}><TaskOf accountId={accountId} orgName={orgName} board={board.data} task={task} documents={documents} refresh={board.refetch} /></OfCompany>}
    </KeyboardAvoidingView>
  )
}

type Tab = 'comments' | 'documents' | 'attachments' | 'history'
interface Part { accountId: string; taskId: string; about: ReactNode; refresh: () => Promise<unknown> }

function TaskOf({ accountId, orgName, board, task: t, documents, refresh }: { accountId: string; orgName: string; board: ProcessDetail; task: ProcessTask; documents: boolean; refresh: () => Promise<unknown> }) {
  const colors = useColors()
  const [tab, setTab] = useState<Tab>(documents ? 'documents' : 'comments')
  const talk = useTalk(accountId, 'task', t.id, board.clientId, { shown: tab === 'comments' })
  const unread = talk.conversation?.unread ?? 0
  const writing = useKeyboardOpen() && tab === 'comments'
  const late = !!t.dueDate && isTaskOpen(t) && daysUntil(t.dueDate) < 0
  const { label, tone } = TASK_STATUS[t.status]
  const tabs: { id: Tab; label: string; name?: string }[] = [
    { id: 'comments', label: 'Comentários', ...(unread > 0 && { label: `Comentários (${unread})`, name: `Comentários, ${unread === 1 ? '1 não lida' : `${unread} não lidas`}` }) },
    { id: 'documents', label: 'Documentos' },
    { id: 'attachments', label: 'Anexos' },
    { id: 'history', label: 'Histórico' },
  ]
  const about = t.description ? <Txt size={15}>{t.description}</Txt> : null
  const part = { accountId, taskId: t.id, about, refresh }
  return (
    <>
      <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 12, gap: 12 }}>
        <View style={{ paddingHorizontal: 20, gap: 6 }}>
          <Txt size={20} weight={800} accessibilityRole="header" numberOfLines={3}>{t.title}</Txt>
          {!writing && (
            <>
              <Txt size={14} tone="muted" numberOfLines={2}>{board.title}{t.competence ? `, ${competenceOf(t.competence)}` : ''}</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <Tag tone={tone}>{label}</Tag>
                <Tag tone="neutral">{`Prioridade ${PRIORITY[t.priority].toLowerCase()}`}</Tag>
                {t.dueDate && <Txt size={14} weight={late ? 700 : 500} tone={late ? 'dangerText' : 'muted'}>{late ? 'Venceu em' : 'Prazo'} {fullDay(t.dueDate)}</Txt>}
              </View>
              <ClosedNotice accountId={accountId} clientId={board.clientId} />
            </>
          )}
        </View>
        {!writing && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
          {tabs.map((x) => <Chip key={x.id} label={x.label} name={x.name} selected={tab === x.id} onPress={() => setTab(x.id)} />)}
        </ScrollView>}
      </View>
      {tab === 'comments' && <Talk talk={talk} about={about} />}
      {tab === 'documents' && <Documents {...part} orgName={orgName} closed={!isTaskOpen(t)} />}
      {tab === 'attachments' && <Attachments {...part} />}
      {tab === 'history' && <History {...part} />}
    </>
  )
}

function Body({ query, about, refresh, children }: { query: { data: unknown; error: Error | null; refetch: () => Promise<unknown> }; about: ReactNode; refresh: () => Promise<unknown>; children: ReactNode }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const all = () => Promise.all([refresh(), query.refetch()])
  const pull = usePull(all)
  return (
    <ScrollView testID="task" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 24, gap: 16 }} refreshControl={<RefreshControl {...pull} />}>
      {about}
      {query.error && <><Notice>{errorText(query.error)}</Notice><Button label="Tentar de novo" onPress={() => void all()} /></>}
      {!query.error && !query.data && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
      {children}
    </ScrollView>
  )
}

const Nothing = ({ children }: { children: string }) => <Txt size={14} tone="muted" style={{ paddingVertical: 14 }}>{children}</Txt>
// Pieces of a Card, with a line between them
function Lines({ children }: { children: ReactNode[] }) {
  const colors = useColors()
  return children.map((child, i) => <View key={i} style={i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }}>{child}</View>)
}

function Documents({ accountId, orgName, taskId, closed, about, refresh }: Part & { orgName: string; closed: boolean }) {
  const query = useTaskDocuments(accountId, taskId)
  const { asked = [], deliverables = [], approvals = [] } = query.data ?? {}
  return (
    <Body query={query} about={about} refresh={refresh}>
      {approvals.length > 0 && <Card title="Aprovações"><Lines>{approvals.map((a) => <ApprovalRequest key={a.id} accountId={accountId} approval={a} />)}</Lines></Card>}
      {query.data && (
        <>
          <Card title="Você envia">
            {asked.length === 0 && <Nothing>Nenhum documento pedido.</Nothing>}
            <Lines>{asked.map((r) => <AskedDocument key={r.id} accountId={accountId} orgName={orgName} asked={r} closed={closed} readAt={query.dataUpdatedAt} read={() => readAsked(accountId, taskId, r.id)} />)}</Lines>
          </Card>
          <Card title="O escritório entrega">
            {deliverables.length === 0 && <Nothing>Nenhum documento a entregar.</Nothing>}
            <Lines>
              {deliverables.map((d) => {
                const payment = paymentText(d)
                const url = d.signedUrl
                return (
                  <View key={d.id} style={{ gap: 6, paddingVertical: 14, alignItems: 'flex-start' }}>
                    <Txt weight={700}>{d.name}</Txt>
                    <Tag tone={d.deliveredAt ? 'success' : 'neutral'}>{d.deliveredAt ? 'Entregue' : 'Ainda não entregue'}</Tag>
                    {payment && <Txt size={14} tone="muted">{payment}</Txt>}
                    {url && <Button kind="plain" align="start" label="Abrir" name={`Abrir ${d.name}`} onPress={() => openFile(url)} />}
                  </View>
                )
              })}
            </Lines>
          </Card>
        </>
      )}
    </Body>
  )
}

function Attachments({ accountId, taskId, about, refresh }: Part) {
  const query = useAttachments(accountId, taskId)
  const files = query.data ?? []
  return (
    <Body query={query} about={about} refresh={refresh}>
      {query.data && (
        <Card>
          {files.length === 0 && <Nothing>Nenhum anexo ainda.</Nothing>}
          <Lines>
            {files.map((f) => {
              const purpose = purposeText(f.purpose)
              const url = f.signedUrl
              return (
                <View key={f.id} style={{ gap: 4, paddingVertical: 14, alignItems: 'flex-start' }}>
                  <Txt weight={700} tone={f.deletedAt ? 'muted' : 'text'} style={f.deletedAt && { textDecorationLine: 'line-through' }}>{f.filename}</Txt>
                  {purpose && <Txt size={14} weight={600}>{purpose}</Txt>}
                  <Txt size={14} tone="muted">{fileSize(f.size)}, por {f.uploaderName}, {dateAndTime(f.createdAt)}</Txt>
                  {f.deletedAt && <Txt size={14} tone="dangerText">Removido por {f.deletedByName ?? 'alguém'}, {dateAndTime(f.deletedAt)}</Txt>}
                  {url && !f.deletedAt && <Button kind="plain" align="start" label="Abrir" name={`Abrir ${f.filename}`} onPress={() => openFile(url)} />}
                </View>
              )
            })}
          </Lines>
        </Card>
      )}
    </Body>
  )
}

function History({ accountId, taskId, about, refresh }: Part) {
  const query = useTaskHistory(accountId, taskId)
  const events = query.data?.flatMap((e) => { const text = eventText(e); return text ? [{ id: e.id, text, when: dateAndTime(e.createdAt) }] : [] }) ?? []
  return (
    <Body query={query} about={about} refresh={refresh}>
      {query.data && (
        <Card>
          {events.length === 0 && <Nothing>Sem histórico ainda.</Nothing>}
          <Lines>{events.map((e) => <View key={e.id} style={{ gap: 2, paddingVertical: 12 }}><Txt size={15}>{e.text}</Txt><Txt size={13} tone="muted">{e.when}</Txt></View>)}</Lines>
        </Card>
      )}
    </Body>
  )
}
