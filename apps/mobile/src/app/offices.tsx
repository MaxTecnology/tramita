import { Alert, ScrollView } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { dismissNotice, switchTo, useSession } from '@/lib/session'
import { Button, Card, IconBox, Notice, Row, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function Offices() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { accounts, activeId, notice } = useSession()
  const open = async (id: string) => {
    try {
      await switchTo(id)
      router.dismissTo('/')
    } catch {
      Alert.alert('Não foi possível trocar', 'Tente de novo.')
    }
  }

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20, gap: 16 }}>
      <Title>Minhas contabilidades</Title>
      <Txt size={15} tone="muted">Cada uma é um acesso separado. Toque para trocar.</Txt>
      {notice && <Notice tone="warning">{notice}</Notice>}
      <Card>
        {accounts.map((account, i) => (
          <Row
            key={account.id}
            title={account.orgName}
            detail={account.id === activeId ? 'Aberta agora' : account.name}
            lead={<IconBox name="home" />}
            right={<Icon name={account.id === activeId ? 'ok' : 'chevron'} size={account.id === activeId ? 22 : 18} color={account.id === activeId ? colors.accent : colors.muted} />}
            last={i === accounts.length - 1}
            onPress={() => void open(account.id)}
          />
        ))}
      </Card>
      <Button label="Entrar em outra contabilidade" onPress={() => { dismissNotice(); router.push('/sign-in') }} />
      <Button kind="plain" label="Voltar" onPress={() => { dismissNotice(); router.dismissTo('/') }} />
    </ScrollView>
  )
}
