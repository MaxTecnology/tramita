import { useMemo, useState, type JSX } from 'react'
import { ActivityIndicator, Alert, FlatList, Pressable, View } from 'react-native'
import { useIsFocused } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, errorText } from '@/lib/api'
import { MAX_MESSAGE, useConversations, useMarkRead, useMessages, useRemoveMessage, useSendMessage, type Kind, type Message } from '@/lib/conversations'
import { setDraft, useDraft } from '@/lib/drafts'
import { dateAndTime, excerpt } from '@/lib/format'
import { useIsCovered } from '@/lib/lock'
import { Button, Field, Notice, Txt } from '@/ui/kit'
import { useReadOnly } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { useKeyboardOpen } from '@/ui/useKeyboardOpen'

const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

// What was typed, and what is being sent, survive a change of tab and leaving the screen.
// shown: the messages are what the screen has open
export function useTalk(accountId: string, kind: Kind, id: string, clientId: string | undefined, { draft = '', shown = true } = {}) {
  const covered = useIsCovered()
  const seen = useIsFocused() && !covered && shown
  const conversations = useConversations(accountId, clientId, { kind, id })
  const conversation = conversations.data?.items.find((c) => c.kind === kind && c.id === id)
  const messages = useMessages(accountId, kind, id, seen)
  // The text offered by who opened it, until the person writes their own: that one outlives the screen
  const [offered, setOffered] = useState(draft)
  const key = `${accountId}/message/${kind}/${id}`
  const text = useDraft(key) ?? offered
  const setText = (next: string) => {
    setOffered('')
    setDraft(key, next || null)
  }
  const sending = useSendMessage(accountId, kind, id, messages.data, () => setText(''))
  const removing = useRemoveMessage(accountId, kind, id)
  useMarkRead(accountId, kind, id, conversation?.unread ?? 0, messages.data, messages.current)
  return {
    conversation, messages, text, setText, sending, removing,
    failed: messages.error ?? conversations.error,
    // Hidden or closed by the office
    gone: isGone(messages.error) || (conversations.isSuccess && !conversation),
    retry: () => void Promise.all([conversations.refetch(), messages.refetch()]),
  }
}

// about: goes above the oldest message, and scrolls with them
export function Talk({ about, talk: { messages, text, setText, sending, removing, failed, gone, retry } }: { about?: JSX.Element | null; talk: ReturnType<typeof useTalk> }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const readOnly = useReadOnly()
  const writing = useKeyboardOpen()
  const newestFirst = useMemo(() => [...(messages.data ?? [])].reverse(), [messages.data])
  const send = () => {
    const content = text.trim()
    if (content) sending.send(content)
  }
  const remove = (messageId: string) => Alert.alert('Remover esta mensagem?', 'O escritório ainda pode ver o que foi removido.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Remover', style: 'destructive', onPress: () => removing.mutate(messageId) },
  ])

  if (gone) return <Txt tone="muted" style={{ padding: 20 }}>Esta conversa não está mais disponível.</Txt>
  return (
    <>
      {failed && <View style={{ padding: 20, gap: 12 }}><Notice>{errorText(failed)}</Notice><Button label="Tentar de novo" onPress={retry} /></View>}
      {messages.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} style={{ marginTop: 24 }} />}
      {/* Inverted: opens at the newest one, and stays there when the keyboard comes up. Its top is the bottom of the screen */}
      <FlatList
        testID="messages"
        inverted
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingTop: readOnly ? insets.bottom + 24 : 20, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        data={newestFirst}
        keyExtractor={(m) => m.id}
        ListFooterComponent={
          <View style={{ gap: 10 }}>
            {about}
            {messages.data?.length === 0 && <Txt tone="muted">{readOnly ? 'Nenhuma mensagem.' : 'Nenhuma mensagem ainda. Escreva a primeira.'}</Txt>}
          </View>
        }
        renderItem={({ item }) => <Bubble message={item} onRemove={readOnly ? undefined : () => remove(item.id)} />}
      />
      {!readOnly && <View testID="write" style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: (writing ? 0 : insets.bottom) + 12, gap: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
        {removing.isError && <Notice>{errorText(removing.error)}</Notice>}
        {sending.error && <Notice>{errorText(sending.error)}</Notice>}
        <Field label="Mensagem" value={text} onChangeText={setText} editable={!sending.sending} multiline maxLength={MAX_MESSAGE} placeholder="Escreva para o escritório" />
        <Button label="Enviar" busy={sending.sending} onPress={send} />
      </View>}
    </>
  )
}

// Like a chat: the company at the right, the office at the left
function Bubble({ message: m, onRemove }: { message: Message; onRemove?: () => void }) {
  const colors = useColors()
  const mine = m.authorType === 'CLIENT'
  const author = (mine ? m.client?.name : m.user?.name) ?? (mine ? 'Cliente' : 'Escritório')
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 4, backgroundColor: mine ? colors.infoBg : colors.surface }}>
      <Txt size={13} weight={700} tone={mine ? 'infoText' : 'muted'}>{author}</Txt>
      {m.deletedAt ? <Txt size={15} tone="muted">Mensagem removida</Txt> : <Txt selectable>{m.content}</Txt>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Txt size={12} tone="muted">{dateAndTime(m.createdAt)}</Txt>
        {mine && !m.deletedAt && onRemove && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Remover mensagem: ${excerpt(m.content ?? '', 40)}`} onPress={onRemove} hitSlop={14}>
            <Txt size={13} weight={600} tone="dangerText">Remover</Txt>
          </Pressable>
        )}
      </View>
    </View>
  )
}
