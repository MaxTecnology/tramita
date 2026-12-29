import { useMemo, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native'
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, errorText } from '@/lib/api'
import { MAX_MESSAGE, useConversations, useMarkRead, useMessages, useRemoveMessage, useSendMessage, whereOf, type Kind, type Message } from '@/lib/conversations'
import { dateAndTime, excerpt } from '@/lib/format'
import { useIsCovered } from '@/lib/lock'
import { useSession } from '@/lib/session'
import { BackButton, Button, Field, Notice, Txt } from '@/ui/kit'
import { useColors } from '@/ui/theme'

export default function Conversation() {
  const { activeId } = useSession()
  // A link from outside may bring anything, even the same one twice
  const { id, kind, clientId, draft } = useLocalSearchParams<{ id: string; kind?: string | string[]; clientId?: string | string[]; draft?: string | string[] }>()
  if (!activeId) return null
  return <ConversationOf key={`${activeId}-${kind}-${id}`} accountId={activeId} id={id} kind={kind === 'request' ? 'request' : 'task'} clientId={one(clientId)} draft={one(draft)} />
}

const one = (param: string | string[] | undefined) => (typeof param === 'string' ? param : '')
const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

function ConversationOf({ accountId, id, kind, clientId, draft }: { accountId: string; id: string; kind: Kind; clientId: string; draft: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const covered = useIsCovered()
  const seen = useIsFocused() && !covered
  const conversations = useConversations(accountId, clientId, { kind, id })
  const conversation = conversations.data?.items.find((c) => c.kind === kind && c.id === id)
  const messages = useMessages(accountId, kind, id, seen)
  const newestFirst = useMemo(() => [...(messages.data ?? [])].reverse(), [messages.data])
  const failed = messages.error ?? conversations.error
  const [text, setText] = useState(draft)
  const sending = useSendMessage(accountId, kind, id, messages.data)
  const removing = useRemoveMessage(accountId, kind, id)
  useMarkRead(accountId, kind, id, conversation?.unread ?? 0, messages.data, seen)

  // Hidden or closed by the office
  const gone = isGone(messages.error) || (conversations.isSuccess && !conversation)
  const send = () => {
    const content = text.trim()
    if (content) sending.mutate(content, { onSuccess: () => setText('') })
  }
  const remove = (messageId: string) => Alert.alert('Remover esta mensagem?', 'O escritório ainda pode ver o que foi removido.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Remover', style: 'destructive', onPress: () => removing.mutate(messageId) },
  ])
  const retry = () => void Promise.all([conversations.refetch(), messages.refetch()])

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={{ paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/conversations'))} />
        {conversation && !gone && (
          <>
            <Txt size={20} weight={800} accessibilityRole="header" numberOfLines={2}>{conversation.title}</Txt>
            <Txt size={14} tone="muted">{whereOf(conversation)}</Txt>
          </>
        )}
      </View>
      {gone ? <Txt tone="muted" style={{ padding: 20 }}>Esta conversa não está mais disponível.</Txt> : (
        <>
          {failed && <View style={{ padding: 20, gap: 12 }}><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={retry} /></View>}
          {messages.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} style={{ marginTop: 24 }} />}
          {messages.data?.length === 0 && <Txt tone="muted" style={{ padding: 20 }}>Nenhuma mensagem ainda. Escreva a primeira.</Txt>}
          {/* Inverted: opens at the newest one, and stays there when the keyboard comes up */}
          <FlatList
            inverted
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 20, gap: 10 }}
            keyboardShouldPersistTaps="handled"
            data={newestFirst}
            keyExtractor={(m) => m.id}
            renderItem={({ item }) => <Bubble message={item} onRemove={() => remove(item.id)} />}
          />
          <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 12, gap: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
            {removing.isError && <Notice>{errorText(removing.error)}</Notice>}
            {sending.isError && <Notice>{errorText(sending.error)}</Notice>}
            <Field label="Mensagem" value={text} onChangeText={setText} editable={!sending.isPending} multiline maxLength={MAX_MESSAGE} placeholder="Escreva para o escritório" />
            <Button label="Enviar" busy={sending.isPending} onPress={send} />
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  )
}

// Like a chat: the company at the right, the office at the left
function Bubble({ message: m, onRemove }: { message: Message; onRemove: () => void }) {
  const colors = useColors()
  const mine = m.authorType === 'CLIENT'
  const author = (mine ? m.client?.name : m.user?.name) ?? (mine ? 'Cliente' : 'Escritório')
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 4, backgroundColor: mine ? colors.infoBg : colors.surface }}>
      <Txt size={13} weight={700} tone={mine ? 'infoText' : 'muted'}>{author}</Txt>
      {m.deletedAt ? <Txt size={15} tone="muted">Mensagem removida</Txt> : <Txt selectable>{m.content}</Txt>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Txt size={12} tone="muted">{dateAndTime(m.createdAt)}</Txt>
        {mine && !m.deletedAt && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Remover mensagem: ${excerpt(m.content ?? '', 40)}`} onPress={onRemove} hitSlop={14}>
            <Txt size={13} weight={600} tone="dangerText">Remover</Txt>
          </Pressable>
        )}
      </View>
    </View>
  )
}
