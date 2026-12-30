import { useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, errorText } from '@/lib/api'
import { daysUntil, fullDay } from '@/lib/format'
import { isCurrentStage, isFinished, isTaskOpen, PRIORITY, processProgress, TASK_STATUS, useProcess, type ProcessTask } from '@/lib/processes'
import { useSession } from '@/lib/session'
import { BackButton, Button, Card, Field, Notice, Progress, Row, Tag, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { ClosedNotice } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

export default function Process() {
  const { activeId } = useSession()
  const { id } = useLocalSearchParams<{ id: string }>()
  return activeId ? <ProcessOf key={`${activeId}-${id}`} accountId={activeId} id={id} /> : null
}

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function ProcessOf({ accountId, id }: { accountId: string; id: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const query = useProcess(accountId, id)
  const pull = usePull(query.refetch)
  const [search, setSearch] = useState('')
  const gone = query.error instanceof ApiError && query.error.status === 404
  const p = gone ? undefined : query.data
  const late = !!p?.dueDate && !isFinished(p) && daysUntil(p.dueDate) < 0
  const wanted = plain(search.trim())

  return (
    <ScrollView testID="process" keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 16 }} refreshControl={<RefreshControl {...pull} />}>
      <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/processes'))} />
      {gone && <Txt tone="muted">Este processo não está mais disponível.</Txt>}
      {query.isError && !gone && <><Notice>{errorText(query.error)}</Notice><Button label="Tentar de novo" onPress={() => void query.refetch()} /></>}
      {query.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
      {p && (
        <>
          <View style={{ gap: 10 }}>
            <Title>{p.title}</Title>
            {p.dueDate && <Txt size={15} weight={late ? 700 : 500} tone={late ? 'dangerText' : 'muted'}>{late ? 'Venceu em' : 'Prazo'} {fullDay(p.dueDate)}</Txt>}
            <Progress value={processProgress(p)} />
          </View>
          <ClosedNotice accountId={accountId} clientId={p.clientId} />
          <Field label="Buscar tarefa" value={search} onChangeText={setSearch} placeholder="Título da tarefa" autoCorrect={false} />
          {p.columns.map((stage) => {
            const tasks = stage.tasks.filter((t) => plain(t.title).includes(wanted))
            return (
              <Card key={stage.id} title={`${stage.title}${isCurrentStage(p, stage.id) ? ', etapa atual' : ''}`}>
                {tasks.length === 0 && <Txt size={14} tone="muted" style={{ paddingVertical: 14 }}>{wanted ? 'Nenhuma tarefa com esse título.' : 'Nenhuma tarefa nesta etapa.'}</Txt>}
                {tasks.map((t, i) => <TaskRow key={t.id} task={t} last={i === tasks.length - 1} onPress={() => router.push({ pathname: '/process/[id]/[task]', params: { id, task: t.id } })} />)}
              </Card>
            )
          })}
        </>
      )}
    </ScrollView>
  )
}

function TaskRow({ task: t, last, onPress }: { task: ProcessTask; last: boolean; onPress: () => void }) {
  const colors = useColors()
  const late = !!t.dueDate && isTaskOpen(t) && daysUntil(t.dueDate) < 0
  const { label, tone } = TASK_STATUS[t.status]
  return (
    <Row
      title={t.title}
      detail={t.dueDate ? `${late ? 'Venceu em' : 'Prazo'} ${fullDay(t.dueDate)}` : undefined}
      late={late}
      says={`${label}, prioridade ${PRIORITY[t.priority]}`}
      below={<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}><Tag tone={tone}>{label}</Tag><Tag tone="neutral">{`Prioridade ${PRIORITY[t.priority].toLowerCase()}`}</Tag></View>}
      right={<Icon name="chevron" size={18} color={colors.muted} />}
      last={last}
      onPress={onPress}
    />
  )
}
