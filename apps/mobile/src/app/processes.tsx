import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { daysUntil, fullDay } from '@/lib/format'
import { isFinished, processProgress, processStage, useProcesses, type ProcessSummary } from '@/lib/processes'
import { useCompany } from '@/lib/queries'
import { useSession } from '@/lib/session'
import { BackButton, Button, Notice, Progress, Tag, Title, Txt } from '@/ui/kit'
import { ClosedNotice } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

export default function Processes() {
  const { activeId } = useSession()
  return activeId ? <ProcessesOf key={activeId} accountId={activeId} /> : null
}

function ProcessesOf({ accountId }: { accountId: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { query: companies, company } = useCompany(accountId)
  const processes = useProcesses(accountId, company?.id)
  const failed = companies.error ?? processes.error
  const refresh = () => Promise.all([companies.refetch(), company && processes.refetch()])
  const pull = usePull(refresh)
  const going = processes.data?.filter((p) => !isFinished(p)) ?? []
  const finished = processes.data?.filter(isFinished) ?? []

  return (
    <ScrollView testID="processes" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 14 }} refreshControl={<RefreshControl {...pull} />}>
      <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/more'))} />
      <View>
        <Title>Processos</Title>
        {company && <Txt size={15} tone="muted">{company.name}</Txt>}
      </View>
      <ClosedNotice accountId={accountId} clientId={company?.id} />
      {failed && <><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={() => void refresh()} /></>}
      {!failed && companies.data?.length === 0 && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
      {!failed && !processes.data && companies.data?.length !== 0 && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
      {processes.data?.length === 0 && <Txt tone="muted">Seu escritório ainda não abriu processos para {company?.name}.</Txt>}
      {going.map((p) => <Process key={p.id} process={p} />)}
      {finished.length > 0 && <Txt size={15} weight={700} tone="muted" accessibilityRole="header" style={{ marginTop: 6 }}>Concluídos</Txt>}
      {finished.map((p) => <Process key={p.id} process={p} finished />)}
    </ScrollView>
  )
}

function Process({ process: p, finished = false }: { process: ProcessSummary; finished?: boolean }) {
  const router = useRouter()
  const colors = useColors()
  const late = !finished && p.dueDate !== null && daysUntil(p.dueDate) < 0
  const due = p.dueDate && `${late ? 'Venceu em' : 'Prazo'} ${fullDay(p.dueDate)}`
  const progress = processProgress(p)
  const stage = processStage(p)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={finished ? `${p.title}, Concluído` : [p.title, stage, due, `${progress}% concluído`].filter(Boolean).join(', ')}
      onPress={() => router.push({ pathname: '/process/[id]', params: { id: p.id } })}
      style={{ backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 12 }}
    >
      <Txt size={17} weight={700}>{p.title}</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Tag tone={finished ? 'success' : 'info'}>{finished ? 'Concluído' : stage}</Tag>
        {due && !finished && <Txt size={14} weight={late ? 700 : 500} tone={late ? 'dangerText' : 'muted'}>{due}</Txt>}
      </View>
      {!finished && <Progress value={progress} />}
    </Pressable>
  )
}
