import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { useConversations, whereOf, type Conversation } from '@/lib/conversations'
import { excerpt, whenOf } from '@/lib/format'
import { useCompany } from '@/lib/queries'
import { useSession } from '@/lib/session'
import { Button, Chip, Count, IconBox, ListItem, Notice, Row, Title, Txt } from '@/ui/kit'
import { ClosedNotice } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

export default function Conversations() {
  const { activeId, accounts } = useSession()
  return activeId ? <ConversationsOf key={activeId} accountId={activeId} orgName={accounts.find((a) => a.id === activeId)?.orgName ?? 'o escritório'} /> : null
}

function ConversationsOf({ accountId, orgName }: { accountId: string; orgName: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { query: companies, company, companies: all } = useCompany(accountId)
  const query = useConversations(accountId, company?.id)
  const [onlyUnread, setOnlyUnread] = useState(false)

  const items = query.data?.items ?? []
  const unread = items.filter((c) => c.unread > 0)
  // The last one was just read: back to everything, and a new message does not bring the filter back
  const allRead = !!query.data && unread.length === 0
  useEffect(() => { if (allRead) setOnlyUnread(false) }, [allRead])
  const shown = onlyUnread && unread.length > 0 ? unread : items
  const failed = companies.error ?? query.error
  const refresh = () => Promise.all([companies.refetch(), company && query.refetch()])
  const pull = usePull(refresh)
  const loading = companies.isPending || (!!company && query.isPending)

  return (
    <FlatList
      testID="conversations"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20 }}
      refreshControl={<RefreshControl {...pull} />}
      data={shown}
      keyExtractor={(c) => `${c.kind}-${c.id}`}
      renderItem={({ item, index }) => (
        <ListItem first={index === 0} last={index === shown.length - 1}>
          <ConversationRow
            conversation={item} last={index === shown.length - 1}
            onPress={() => router.push({ pathname: '/conversation/[id]', params: { id: item.id, kind: item.kind, clientId: company?.id ?? '' } })}
          />
        </ListItem>
      )}
      ListHeaderComponent={(
        <View style={{ gap: 14, paddingBottom: 16 }}>
          <View>
            <Title>Conversas</Title>
            <Txt size={15} tone="muted">{company && all.length > 1 ? company.name : `O que você conversa com ${orgName}`}</Txt>
          </View>
          <ClosedNotice accountId={accountId} clientId={company?.id} />
          {unread.length > 0 && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Chip label="Todas" selected={!onlyUnread} onPress={() => setOnlyUnread(false)} />
              <Chip label={`Não lidas, ${unread.length}`} selected={onlyUnread} onPress={() => setOnlyUnread(true)} />
            </View>
          )}
          {failed && <><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={refresh} /></>}
          {!failed && loading && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
          {!failed && companies.data?.length === 0 && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
          {!failed && query.data && items.length === 0 && (
            <>
              <Txt weight={700}>Nenhuma conversa ainda</Txt>
              {!company?.closed && <Txt tone="muted">Quando você ou o escritório escrever sobre uma guia, um documento ou uma solicitação, aparece aqui.</Txt>}
            </>
          )}
        </View>
      )}
      ListFooterComponent={query.data?.hasMore ? <Txt size={14} tone="muted" style={{ paddingTop: 12 }}>Aqui estão as 100 mais recentes.</Txt> : undefined}
    />
  )
}

function ConversationRow({ conversation: c, last, onPress }: { conversation: Conversation; last: boolean; onPress: () => void }) {
  const about = [whereOf(c), c.lastMessage && whenOf(c.lastMessage.createdAt)].filter(Boolean).join(', ')
  return (
    <Row
      lead={<IconBox name="chat" />}
      title={c.title}
      detail={c.lastMessage ? `${c.lastMessage.authorName}: ${excerpt(c.lastMessage.content)}` : 'Nenhuma mensagem ainda'}
      below={<Txt size={13} tone="muted">{about}</Txt>}
      says={[about, c.unread > 0 && (c.unread === 1 ? '1 não lida' : `${c.unread} não lidas`)].filter(Boolean).join(', ')}
      right={c.unread > 0 && <Count>{c.unread}</Count>}
      last={last}
      onPress={onPress}
    />
  )
}
