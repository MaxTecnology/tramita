import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { whereOf, type Kind } from '@/lib/conversations'
import { processPlace } from '@/lib/processes'
import { requestPlace } from '@/lib/requests'
import { sendPlace } from '@/lib/sending'
import { useSession } from '@/lib/session'
import { BackButton, Button, Txt } from '@/ui/kit'
import { ClosedNotice, OfCompany } from '@/ui/ReadOnly'
import { Talk, useTalk } from '@/ui/Talk'
import { useColors } from '@/ui/theme'
import { useKeyboardOpen } from '@/ui/useKeyboardOpen'

export default function Conversation() {
  const { activeId } = useSession()
  // A link from outside may bring anything, even the same one twice
  const { id, kind, clientId, draft } = useLocalSearchParams<{ id: string; kind?: string | string[]; clientId?: string | string[]; draft?: string | string[] }>()
  if (!activeId) return null
  return <ConversationOf key={`${activeId}-${kind}-${id}`} accountId={activeId} id={id} kind={kind === 'request' ? 'request' : 'task'} clientId={one(clientId)} draft={one(draft)} />
}

const one = (param: string | string[] | undefined) => (typeof param === 'string' ? param : '')

function ConversationOf({ accountId, id, kind, clientId, draft }: { accountId: string; id: string; kind: Kind; clientId: string; draft: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const talk = useTalk(accountId, kind, id, clientId, { draft })
  const { conversation, gone } = talk
  const writing = useKeyboardOpen()
  const place = processPlace(conversation?.link)
  const asked = sendPlace(conversation?.link)
  const from = requestPlace(conversation?.link)

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={{ paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/conversations'))} />
        {conversation && !gone && (
          <>
            <Txt size={20} weight={800} accessibilityRole="header" numberOfLines={2}>{conversation.title}</Txt>
            <Txt size={14} tone="muted">{whereOf(conversation)}</Txt>
            <ClosedNotice accountId={accountId} clientId={clientId} />
            {!writing && place && <Button kind="plain" align="start" label="Ver processo" onPress={() => router.push({ pathname: '/process/[id]/[task]', params: { ...place, tab: 'documents' } })} />}
            {!writing && from && <Button kind="plain" align="start" label="Ver solicitação" onPress={() => router.dismissTo({ pathname: '/requests', params: { request: from } })} />}
            {!writing && asked && <Button kind="plain" align="start" label="Ver documentos pedidos" onPress={() => router.dismissTo({ pathname: '/send', params: asked })} />}
          </>
        )}
      </View>
      <OfCompany accountId={accountId} clientId={clientId}><Talk talk={talk} /></OfCompany>
    </KeyboardAvoidingView>
  )
}
