import { Alert, ActivityIndicator, ScrollView } from 'react-native'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { itemsWaiting } from '@/lib/format'
import { useCompany, useWaiting } from '@/lib/queries'
import { chooseCompany, useSession } from '@/lib/session'
import { Button, Card, IconBox, Notice, Row, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function Companies() {
  const { activeId } = useSession()
  return activeId ? <CompaniesOf key={activeId} accountId={activeId} /> : null
}

function CompaniesOf({ accountId }: { accountId: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { company, companies, query } = useCompany(accountId)
  const waiting = useWaiting(accountId, companies)
  const queries = useQueryClient()
  const failed = query.isError || companies.some((c) => waiting[c.id]?.failed)
  const retry = () => void Promise.all([query.refetch(), queries.refetchQueries({ queryKey: [accountId, 'home'] })])
  const open = async (id: string) => {
    try {
      await chooseCompany(accountId, id)
      router.dismissTo('/')
    } catch {
      Alert.alert('Não foi possível trocar', 'Tente de novo.')
    }
  }
  const detail = (id: string, closed = false) => {
    if (closed) return 'Encerrada, só para consulta'
    const { count, failed } = waiting[id] ?? {}
    if (count !== undefined) return count === 0 ? 'Tudo em dia' : itemsWaiting(count)
    return failed ? 'Não foi possível conferir' : 'Conferindo...'
  }

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20, gap: 16 }}>
      <Title>Minhas empresas</Title>
      <Txt size={15} tone="muted">Toque para ver as guias e os pedidos de cada uma.</Txt>
      {query.isError && <Notice>{errorText(query.error)}</Notice>}
      {query.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
      {companies.length > 0 && (
        <Card>
          {companies.map(({ id, name, closed }, i) => {
            const current = id === company?.id
            return (
              <Row
                key={id}
                title={name}
                detail={detail(id, closed)}
                selected={current}
                lead={<IconBox name="home" />}
                right={<Icon name={current ? 'ok' : 'chevron'} size={current ? 22 : 18} color={current ? colors.accent : colors.muted} />}
                last={i === companies.length - 1}
                onPress={() => void open(id)}
              />
            )
          })}
        </Card>
      )}
      {failed && <Button label="Tentar de novo" onPress={retry} />}
      <Button kind="plain" label="Voltar" onPress={() => router.dismissTo('/')} />
    </ScrollView>
  )
}
