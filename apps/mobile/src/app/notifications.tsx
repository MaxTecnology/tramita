import { useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { whenOf } from '@/lib/format'
import { openNotice, useMarkNotice, useNotices, useReadAll, useUnreadNotices, type InboxNotice, type NoticeFilter } from '@/lib/notices'
import { useCompany } from '@/lib/queries'
import { useSession } from '@/lib/session'
import { BackButton, Button, Chip, ListItem, Notice, Row, Title, Txt } from '@/ui/kit'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

export default function Notifications() {
  const { activeId, accounts } = useSession()
  return activeId ? <NotificationsOf key={activeId} accountId={activeId} orgName={accounts.find((a) => a.id === activeId)?.orgName ?? ''} /> : null
}

function NotificationsOf({ accountId, orgName }: { accountId: string; orgName: string }) {
  const router = useRouter()
  const queries = useQueryClient()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [filter, setFilter] = useState<NoticeFilter>('all')
  const { companies } = useCompany(accountId)
  const unread = useUnreadNotices(accountId)
  const list = useNotices(accountId, filter)
  const change = useMarkNotice(accountId)
  const readAll = useReadAll(accountId)
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const refresh = () => queries.refetchQueries({ queryKey: [accountId, 'notices'], type: 'active' })
  const pull = usePull(refresh)

  const onError = (error: Error) => Alert.alert('Não foi possível mudar', errorText(error))
  const open = (n: InboxNotice) => { openNotice(router, queries, accountId, n).catch(() => Alert.alert('Não foi possível abrir', 'Tente de novo.')) }

  return (
    <FlatList
      testID="notifications"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 }}
      refreshControl={<RefreshControl {...pull} />}
      data={items}
      keyExtractor={(n) => n.id}
      renderItem={({ item, index }) => (
        <ListItem first={index === 0} last={index === items.length - 1}>
          <NoticeRow
            notice={item} company={companies.length > 1 ? companies.find((c) => c.id === item.clientId)?.name : undefined} last={index === items.length - 1}
            onOpen={() => open(item)} onChange={() => change.mutate({ id: item.id, read: !item.readAt }, { onError })}
          />
        </ListItem>
      )}
      ListHeaderComponent={(
        <View style={{ gap: 14, paddingBottom: 16 }}>
          <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          <View>
            <Title>Notificações</Title>
            <Txt size={15} tone="muted">{companies.length > 1 ? 'De todas as suas empresas' : `Avisos da ${orgName}`}</Txt>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label="Todas" selected={filter === 'all'} onPress={() => setFilter('all')} />
            <Chip label={unread > 0 ? `Não lidas, ${unread}` : 'Não lidas'} selected={filter === 'unread'} onPress={() => setFilter('unread')} />
            <Chip label="Lidas" selected={filter === 'read'} onPress={() => setFilter('read')} />
          </View>
          {unread > 0 && <Button kind="outline" label="Marcar todas como lidas" busy={readAll.isPending} onPress={() => readAll.mutate(undefined, { onError })} />}
          {list.error && <><Notice>{errorText(list.error)}</Notice><Button label="Tentar de novo" onPress={() => void refresh()} /></>}
          {list.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
          {list.data && items.length === 0 && <Txt tone="muted">Nenhuma notificação por aqui.</Txt>}
        </View>
      )}
      ListFooterComponent={list.hasNextPage ? <View style={{ paddingTop: 16 }}><Button kind="outline" label="Carregar mais" busy={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} /></View> : undefined}
    />
  )
}

function NoticeRow({ notice: n, company, last, onOpen, onChange }: { notice: InboxNotice; company: string | undefined; last: boolean; onOpen: () => void; onChange: () => void }) {
  const colors = useColors()
  const about = [company, whenOf(n.createdAt)].filter(Boolean).join(', ')
  return (
    <View style={[styles.row, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
      <View style={{ flex: 1 }}>
        <Row title={n.title} detail={n.body || undefined} below={<Txt size={13} tone="muted">{about}</Txt>} says={n.readAt ? about : `${about}, não lida`} last onPress={onOpen} />
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${n.readAt ? 'Marcar como não lida' : 'Marcar como lida'}: ${n.title}`} onPress={onChange} style={styles.mark}>
        <View style={[styles.dot, { borderColor: n.readAt ? colors.muted : colors.accent, backgroundColor: n.readAt ? 'transparent' : colors.accent }]} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  mark: { width: 44, minHeight: 44, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 },
})
