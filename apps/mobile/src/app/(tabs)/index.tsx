import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { dayAndMonth, daysUntil, formatBRL, itemsWaiting, nearDate, shortDate } from '@/lib/format'
import { useCompany, useHome, useOffice, useWaiting, type TodoItem } from '@/lib/queries'
import { useUnreadNotices } from '@/lib/notices'
import { processPlace } from '@/lib/processes'
import { sendPlace } from '@/lib/sending'
import { turnPushOff, turnPushOn, usePushStatus } from '@/lib/push'
import { chooseCompany, dismissNotice, useSession } from '@/lib/session'
import { Button, Card, Count, IconBox, Notice, Row, styles as kit, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { ClosedNotice } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

// Someone with dozens of companies still finds their own list on the screen
const OTHERS_SHOWN = 3
const ICON = { guide: 'doc', document: 'up', approval: 'ok' } as const

function describe(t: TodoItem, late: boolean): string {
  const when = t.dueDate && nearDate(t.dueDate)
  if (t.kind === 'guide') {
    const text = !when ? 'Guia a pagar' : late ? `Venceu em ${when}` : `Vence ${when}`
    return t.amount ? `${text}, ${formatBRL(t.amount)}` : text
  }
  if (t.rejectionReason) return `Recusado: ${t.rejectionReason}`
  if (t.kind === 'approval') return 'Falta sua aprovação'
  if (!when) return 'Falta enviar'
  return late ? `Era para ${when}` : `Enviar até ${when}`
}

function Leaf({ item, late }: { item: TodoItem; late: boolean }) {
  const colors = useColors()
  if (!item.dueDate) return <IconBox name={ICON[item.kind]} />
  const { day, month } = dayAndMonth(item.dueDate)
  const tone = late ? 'dangerText' : 'infoText'
  return (
    <View style={[kit.leaf, { backgroundColor: late ? colors.dangerBg : colors.infoBg }]}>
      <Txt size={20} weight={800} tone={tone} style={{ lineHeight: 24 }}>{day}</Txt>
      <Txt size={12} weight={600} tone={tone} style={{ lineHeight: 15 }}>{month}</Txt>
    </View>
  )
}

// "All done" is only for who has nothing waiting in any company
function heading(count: number | undefined, othersDone: boolean): string {
  if (count === undefined) return 'Início'
  if (count === 0) return othersDone ? 'Tudo em dia' : 'Nada nesta empresa'
  return itemsWaiting(count)
}

// Before the question of the phone, which the iPhone asks a single time
function AskForNotices() {
  const colors = useColors()
  if (usePushStatus() !== 'ask') return null
  return (
    <View style={[kit.card, { backgroundColor: colors.surface, paddingVertical: 16, gap: 10 }]}>
      <Txt weight={700}>Quer receber os avisos neste celular?</Txt>
      <Txt size={14} tone="muted">Quando chegar uma guia ou o escritório pedir um documento, você fica sabendo na hora.</Txt>
      <Button label="Ativar notificações" onPress={() => { turnPushOn().catch(() => undefined) }} />
      <Button kind="plain" label="Agora não" onPress={() => { turnPushOff().catch(() => undefined) }} />
    </View>
  )
}

export default function Home() {
  const { activeId, accounts, notice } = useSession()
  return activeId ? <HomeOf key={activeId} accountId={activeId} orgName={accounts.find((a) => a.id === activeId)?.orgName ?? ''} notice={notice} /> : null
}

function HomeOf({ accountId, orgName, notice }: { accountId: string; orgName: string; notice: string | null }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const queries = useQueryClient()
  const { query: companies, company, companies: all } = useCompany(accountId)
  const waiting = useWaiting(accountId, all)
  const unread = useUnreadNotices(accountId)
  const others = all.filter((c) => c.id !== company?.id)
  const othersDone = others.every((c) => waiting[c.id]?.count === 0)
  const waitingElsewhere = others.filter((c) => waiting[c.id]?.count)
  const unknown = others.filter((c) => waiting[c.id]?.failed)
  const openCompany = (id: string) => { chooseCompany(accountId, id).catch(() => Alert.alert('Não foi possível trocar', 'Tente de novo.')) }
  const openDocument = (id: string) => router.push({ pathname: '/document/[id]', params: { id } })
  const openItem = (t: TodoItem): (() => void) | undefined => {
    if (t.kind === 'guide') return () => openDocument(t.id)
    const task = processPlace(t.link)
    if (task) return () => router.push({ pathname: '/process/[id]/[task]', params: { ...task, tab: 'documents' } })
    const place = sendPlace(t.link)
    return place ? () => router.navigate({ pathname: '/send', params: place }) : undefined
  }
  const home = useHome(accountId, company?.id)
  const office = useOffice(accountId)
  const failed = companies.error ?? home.error
  const refresh = () => Promise.all([companies.refetch(), office.refetch(), queries.refetchQueries({ queryKey: [accountId, 'home'] })])
  const pull = usePull(refresh)

  const more = waitingElsewhere.length - OTHERS_SHOWN
  const chevron = <Icon name="chevron" size={18} color={colors.muted} />

  return (
    <ScrollView
      testID="home"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ paddingBottom: 24 }}
      refreshControl={<RefreshControl {...pull} />}
    >
      <View style={[styles.band, { backgroundColor: colors.band, paddingTop: insets.top + 12 }]}>
        <View style={styles.top}>
          {office.data?.logoUrl ? (
            <View style={styles.logo}>
              <Image source={{ uri: office.data.logoUrl }} resizeMode="contain" style={{ width: '100%', height: '100%' }} accessibilityLabel={office.data.name} />
            </View>
          ) : (
            <Txt weight={700} numberOfLines={2} style={{ color: '#FFFFFF', flex: 1 }}>{office.data?.name ?? orgName}</Txt>
          )}
          <Pressable
            accessibilityRole="button" accessibilityLabel={unread === 0 ? 'Notificações' : `Notificações, ${unread === 1 ? '1 não lida' : `${unread} não lidas`}`}
            onPress={() => router.push('/notifications')} style={[styles.swap, { backgroundColor: colors.bandActive }]}
          >
            <Icon name="bell" size={22} color="#FFFFFF" />
            {unread > 0 && <View style={styles.badge}><Count>{unread > 99 ? '99+' : unread}</Count></View>}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Trocar de contabilidade" onPress={() => router.push('/offices')} style={[styles.swap, { backgroundColor: colors.bandActive }]}>
            <Icon name="swap" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        {company && others.length === 0 && <Txt size={15} tone="bandMuted" style={{ marginTop: 20 }}>{company.name}</Txt>}
        {company && others.length > 0 && (
          <Pressable
            accessibilityRole="button" accessibilityLabel={`${company.name}, trocar de empresa`} onPress={() => router.push('/companies')}
            style={[styles.company, { backgroundColor: colors.bandActive }]}
          >
            <Txt size={15} weight={600} numberOfLines={2} style={{ color: '#FFFFFF', flex: 1 }}>{company.name}</Txt>
            <Icon name="chevron" size={18} color="#FFFFFF" />
          </Pressable>
        )}
        <Title style={{ color: '#FFFFFF', marginTop: !company ? 20 : others.length > 0 ? 14 : 4 }}>{company?.closed ? 'Só para consulta' : heading(home.data?.todo.length, othersDone)}</Title>
      </View>

      <View style={styles.body}>
        {notice && <><Notice tone="warning">{notice}</Notice><Button kind="plain" label="Entendi" onPress={dismissNotice} /></>}
        {/* With data already on screen, a refresh that fails only warns */}
        {failed && <><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={refresh} /></>}
        {!failed && unknown[0] && (
          <>
            <Notice tone="warning">{unknown.length === 1 ? `Não foi possível conferir a empresa ${unknown[0].name}.` : `Não foi possível conferir ${unknown.length} das suas outras empresas.`}</Notice>
            <Button label="Tentar de novo" onPress={refresh} />
          </>
        )}
        <ClosedNotice accountId={accountId} clientId={company?.id} />
        <AskForNotices />
        {!failed && companies.data?.length === 0 && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
        {!failed && !home.data && companies.data?.length !== 0 && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} style={{ marginTop: 24 }} />}
        {waitingElsewhere.length > 0 && (
          <Card title="Nas suas outras empresas">
            {waitingElsewhere.slice(0, OTHERS_SHOWN).map((c, i) => (
              <Row key={c.id} title={`${c.name}: ${itemsWaiting(waiting[c.id]?.count ?? 0)}`} lead={<IconBox name="home" />} right={chevron} last={i === waitingElsewhere.length - 1} onPress={() => openCompany(c.id)} />
            ))}
            {more > 0 && <Row title={more === 1 ? 'Mais 1 empresa com itens esperando você' : `Mais ${more} empresas com itens esperando você`} right={chevron} last onPress={() => router.push('/companies')} />}
          </Card>
        )}
        {home.data?.todo.length === 0 && !company?.closed && <Txt tone="muted">Quando o escritório enviar uma guia ou pedir um documento, aparece aqui.</Txt>}
        {!!home.data?.todo.length && (
          <Card title="Por vencimento">
            {home.data.todo.map((t, i, all) => {
              const late = t.dueDate !== null && daysUntil(t.dueDate) < 0
              const open = openItem(t)
              return <Row key={`${t.kind}-${t.id}`} lead={<Leaf item={t} late={late} />} title={t.title} detail={describe(t, late)} late={late || !!t.rejectionReason} last={i === all.length - 1} right={open && chevron} onPress={open} />
            })}
          </Card>
        )}
        {!!home.data?.newDocuments.length && (
          <Card title="Chegou do escritório">
            {home.data.newDocuments.map((d, i, all) => <Row key={d.id} lead={<IconBox name="doc" />} title={d.title} detail={shortDate(d.createdAt)} right={chevron} last={i === all.length - 1} onPress={() => openDocument(d.id)} />)}
          </Card>
        )}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  band: { paddingHorizontal: 20, paddingBottom: 24, borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  logo: { width: 116, height: 44, marginRight: 'auto', borderRadius: 10, backgroundColor: '#FFFFFF', padding: 4 },
  badge: { position: 'absolute', top: -6, right: -6 },
  swap: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  company: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, marginTop: 16 },
  body: { padding: 20, gap: 16 },
})
