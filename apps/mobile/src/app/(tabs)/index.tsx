import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError } from '@/lib/api'
import { dayAndMonth, daysUntil, formatBRL, nearDate, shortDate } from '@/lib/format'
import { useCompanies, useHome, useOffice, type TodoItem } from '@/lib/queries'
import { turnPushOff, turnPushOn, usePushStatus } from '@/lib/push'
import { dismissNotice, useSession } from '@/lib/session'
import { Button, Card, IconBox, Notice, Row, styles as kit, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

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

function heading(count: number | undefined): string {
  if (count === undefined) return 'Início'
  if (count === 0) return 'Tudo em dia'
  return count === 1 ? '1 item espera você' : `${count} itens esperam você`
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
  const companies = useCompanies(accountId)
  const company = companies.data?.[0]
  const home = useHome(accountId, company?.id)
  const office = useOffice(accountId)
  const failed = companies.error ?? home.error
  const refresh = () => void Promise.all([companies.refetch(), office.refetch(), company && home.refetch()])

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ paddingBottom: 24 }}
      refreshControl={<RefreshControl refreshing={home.isRefetching || companies.isRefetching} onRefresh={refresh} tintColor={colors.accent} progressViewOffset={insets.top} />}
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
          <Pressable accessibilityRole="button" accessibilityLabel="Trocar de contabilidade" onPress={() => router.push('/offices')} style={[styles.swap, { backgroundColor: colors.bandActive }]}>
            <Icon name="swap" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        {company && <Txt size={15} tone="bandMuted" style={{ marginTop: 20 }}>{company.name}</Txt>}
        <Title style={{ color: '#FFFFFF', marginTop: company ? 4 : 20 }}>{heading(home.data?.todo.length)}</Title>
      </View>

      <View style={styles.body}>
        {notice && <><Notice tone="warning">{notice}</Notice><Button kind="plain" label="Entendi" onPress={dismissNotice} /></>}
        {/* With data already on screen, a refresh that fails only warns */}
        {failed && <><Notice>{failed instanceof ApiError ? failed.message : 'Não foi possível carregar. Tente de novo.'}</Notice><Button label="Tentar de novo" onPress={refresh} /></>}
        <AskForNotices />
        {!failed && companies.data?.length === 0 && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
        {!failed && !home.data && companies.data?.length !== 0 && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} style={{ marginTop: 24 }} />}
        {home.data?.todo.length === 0 && <Txt tone="muted">Quando o escritório enviar uma guia ou pedir um documento, aparece aqui.</Txt>}
        {!!home.data?.todo.length && (
          <Card title="Por vencimento">
            {home.data.todo.map((t, i, all) => {
              const late = t.dueDate !== null && daysUntil(t.dueDate) < 0
              return <Row key={`${t.kind}-${t.id}`} lead={<Leaf item={t} late={late} />} title={t.title} detail={describe(t, late)} late={late || !!t.rejectionReason} last={i === all.length - 1} />
            })}
          </Card>
        )}
        {!!home.data?.newDocuments.length && (
          <Card title="Chegou do escritório">
            {home.data.newDocuments.map((d, i, all) => <Row key={d.id} lead={<IconBox name="doc" />} title={d.title} detail={shortDate(d.createdAt)} last={i === all.length - 1} />)}
          </Card>
        )}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  band: { paddingHorizontal: 20, paddingBottom: 24, borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  logo: { width: 116, height: 44, borderRadius: 10, backgroundColor: '#FFFFFF', padding: 4 },
  swap: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  body: { padding: 20, gap: 16 },
})
