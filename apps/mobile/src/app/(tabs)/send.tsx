import { useEffect, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { competenceOf } from '@/lib/format'
import { useCompany, useHome } from '@/lib/queries'
import { firstMonth, readAskedIn, useAskedIn, useMonths, type TaskAsking } from '@/lib/sending'
import { useSession } from '@/lib/session'
import { ApprovalRequest } from '@/ui/ApprovalRequest'
import { AskedDocument } from '@/ui/AskedDocument'
import { Button, Card, Chip, Notice, Row, Tag, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { ClosedNotice, OfCompany, useReadOnly } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

export default function Send() {
  const { activeId, accounts } = useSession()
  const orgName = accounts.find((a) => a.id === activeId)?.orgName ?? ''
  return activeId ? <SendOf key={activeId} accountId={activeId} orgName={orgName} several={accounts.length > 1} /> : null
}

// several: more than one office on this phone
function SendOf({ accountId, orgName, several }: { accountId: string; orgName: string; several: boolean }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { query, company, companies } = useCompany(accountId)
  if (company) return <OfCompany accountId={accountId} clientId={company.id}><Months key={company.id} accountId={accountId} orgName={orgName} clientId={company.id} about={[several && `Para ${orgName}`, companies.length > 1 && company.name].filter(Boolean).join(', ')} refreshCompanies={query.refetch} /></OfCompany>
  return (
    <View style={{ flex: 1, backgroundColor: colors.background, padding: 20, paddingTop: insets.top + 20, gap: 16 }}>
      <Title>Enviar</Title>
      {query.isError && <><Notice>{errorText(query.error)}</Notice><Button label="Tentar de novo" onPress={() => void query.refetch()} /></>}
      {query.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
      {query.data && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
    </View>
  )
}

const monthLabel = (competence: string, pending: number | undefined, readOnly: boolean) => {
  if (readOnly) return competenceOf(`${competence}-01`)
  const waiting = pending === undefined ? 'nada pedido' : pending === 0 ? 'em dia' : pending === 1 ? '1 pendente' : `${pending} pendentes`
  return `${competenceOf(`${competence}-01`)}, ${waiting}`
}

function Months({ accountId, orgName, clientId, about, refreshCompanies }: { accountId: string; orgName: string; clientId: string; about: string; refreshCompanies: () => Promise<unknown> }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const readOnly = useReadOnly()
  const navigation = useNavigation<{ setParams: (params: object) => void }>()
  const linked = useLocalSearchParams<{ competence?: string | string[]; task?: string | string[] }>()
  const wanted = typeof linked.competence === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(linked.competence) ? linked.competence : null
  const [chosen, setChosen] = useState<string | null>(wanted)
  const [first, setFirst] = useState<string | null>(typeof linked.task === 'string' ? linked.task : null)
  // Used once: left in the address, they would open the same month in the next company
  useEffect(() => {
    if (linked.competence === undefined && linked.task === undefined) return
    if (wanted) setChosen(wanted)
    if (typeof linked.task === 'string') setFirst(linked.task)
    // Of this screen: right after opening, the one in front may still be the one that is leaving
    navigation.setParams({ competence: undefined, task: undefined })
  }, [wanted, linked.competence, linked.task, navigation])

  const months = useMonths(accountId, clientId)
  // Chosen once: sending the last document of a month does not move the person to another one
  useEffect(() => { if (!chosen && months.data) setChosen(firstMonth(months.data)) }, [chosen, months.data])
  const asked = useAskedIn(accountId, clientId, chosen)
  const home = useHome(accountId, clientId)
  const inProcesses = home.data?.documentsToSendInProcesses ?? 0
  const refresh = () => Promise.all([refreshCompanies(), months.refetch(), home.refetch(), chosen && asked.refetch()])
  const pull = usePull(refresh)

  const failed = months.error ?? asked.error
  const shown = months.data ?? []
  const options: { competence: string; pending?: number }[] = chosen && months.data && !shown.some((m) => m.competence === chosen) ? [{ competence: chosen }, ...shown] : shown
  const tasks = asked.data?.tasks ?? []
  // The one of the notice comes first
  const sorted = [...tasks.filter((t) => t.taskId === first), ...tasks.filter((t) => t.taskId !== first)]
  const nothingYet = months.data?.length === 0 && !chosen

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        testID="send"
        contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, gap: 16 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl {...pull} />}
      >
        <View>
          <Title>Enviar</Title>
          <Txt size={15} tone="muted">{about || 'O que o escritório pediu a você'}</Txt>
        </View>
        <ClosedNotice accountId={accountId} clientId={clientId} />
        {inProcesses > 0 && (
          <Card>
            <Row title={inProcesses === 1 ? '1 documento pedido em processos' : `${inProcesses} documentos pedidos em processos`} detail="Ver processos" right={<Icon name="chevron" size={18} color={colors.muted} />} last onPress={() => router.push('/processes')} />
          </Card>
        )}
        {options.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
            {options.map((m) => <Chip key={m.competence} label={monthLabel(m.competence, m.pending, readOnly)} selected={m.competence === chosen} onPress={() => setChosen(m.competence)} />)}
          </ScrollView>
        )}
        {failed && <><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={() => void refresh()} /></>}
        {!failed && !nothingYet && !asked.data && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
        {nothingYet && inProcesses === 0 && <Txt tone="muted">{readOnly ? 'Nenhum documento pedido.' : 'Quando o escritório precisar de algo, aparece aqui.'}</Txt>}
        {asked.data && tasks.length === 0 && <Txt tone="muted">Nada pedido pelo escritório neste mês.</Txt>}
        {chosen && sorted.map((t) => <Task key={t.taskId} accountId={accountId} orgName={orgName} clientId={clientId} competence={chosen} task={t} readAt={asked.dataUpdatedAt} />)}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function Task({ accountId, orgName, clientId, competence, task: t, readAt }: { accountId: string; orgName: string; clientId: string; competence: string; task: TaskAsking; readAt: number }) {
  const router = useRouter()
  const colors = useColors()
  const items = [
    ...t.approvals.map((a) => <ApprovalRequest key={a.id} accountId={accountId} approval={a} />),
    ...t.requests.map((r) => <AskedDocument key={r.id} accountId={accountId} orgName={orgName} asked={r} closed={t.closed} readAt={readAt} read={() => readAskedIn(accountId, clientId, competence, r.id)} />),
  ]
  const unread = t.unreadMessages
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: 18, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 }}>
      <Txt size={18} weight={700} accessibilityRole="header">{t.title}</Txt>
      <Txt size={14} tone="muted">{t.departmentName}</Txt>
      {t.closed && <View style={{ alignSelf: 'flex-start', marginTop: 6 }}><Tag tone="neutral">Encerrada pelo escritório</Tag></View>}
      {items.map((item, i) => <View key={item.key} style={i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }}>{item}</View>)}
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        <Button
          kind="plain"
          label={unread === 0 ? 'Conversa' : `Conversa, ${unread === 1 ? '1 não lida' : `${unread} não lidas`}`}
          name={`Conversa sobre ${t.title}${unread === 0 ? '' : `, ${unread === 1 ? '1 não lida' : `${unread} não lidas`}`}`}
          onPress={() => router.push({ pathname: '/conversation/[id]', params: { id: t.taskId, kind: 'task', clientId } })}
        />
      </View>
    </View>
  )
}
