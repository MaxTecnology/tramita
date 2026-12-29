import { Alert, Linking, ScrollView, Switch, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appVersion } from '@/lib/api'
import { isFinished, useProcesses } from '@/lib/processes'
import { isRequestOpen, useRequests } from '@/lib/requests'
import { changeLock, useLockOn } from '@/lib/lock'
import { useCompany } from '@/lib/queries'
import { turnPushOff, turnPushOn, usePushStatus } from '@/lib/push'
import { signOut, useSession } from '@/lib/session'
import { Card, Row, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function More() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { accounts, activeId } = useSession()
  const active = accounts.find((a) => a.id === activeId)
  const lockOn = useLockOn()
  const company = useCompany(activeId ?? '').company
  const companyId = company?.id
  const processes = useProcesses(activeId ?? '', companyId).data
  const openRequests = useRequests(activeId ?? '', companyId).data?.filter(isRequestOpen).length

  const switchLock = async (on: boolean) => {
    try {
      const result = await changeLock(on)
      if (result === 'unavailable') Alert.alert('Biometria indisponível', 'Cadastre a digital, o rosto ou um código nos ajustes do celular e tente de novo.')
    } catch {
      Alert.alert('Não foi possível mudar', 'Tente de novo.')
    }
  }

  const push = usePushStatus()
  const switchPush = async (on: boolean) => {
    try {
      const result = on ? await turnPushOn() : await turnPushOff()
      if (result !== 'blocked') return
      Alert.alert('Notificações bloqueadas no celular', 'Libere as notificações do Tramita nos ajustes do celular.', [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Abrir ajustes', onPress: () => void Linking.openSettings() },
      ])
    } catch {
      Alert.alert('Não foi possível mudar', 'Confira a internet e tente de novo.')
    }
  }

  const leave = () => {
    if (!active) return
    Alert.alert(`Sair da ${active.orgName}?`, 'Para voltar, você vai precisar do e-mail e da senha.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair',
        style: 'destructive',
        onPress: () => { signOut(active.id).catch(() => Alert.alert('Não foi possível sair', 'Tente de novo.')) },
      },
    ])
  }

  const chevron = <Icon name="chevron" size={18} color={colors.muted} />
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20, gap: 16 }}>
      <View>
        <Title>Mais</Title>
        {active && <Txt size={14} tone="muted">{active.name}, cliente da {active.orgName}</Txt>}
      </View>
      <Card>
        <Row title="Meus dados" detail="Nome, telefone, senha e aparência" lead={<Icon name="person" color={colors.accent} />} right={chevron} last={false} onPress={() => router.push('/profile')} />
        <Row title="Minhas contabilidades" detail="Trocar ou entrar em outra" lead={<Icon name="swap" color={colors.accent} />} right={chevron} last={false} onPress={() => router.push('/offices')} />
        <Row title="Processos" detail={company?.closed ? undefined : processes && `${processes.filter((p) => !isFinished(p)).length} em andamento`} lead={<Icon name="steps" color={colors.accent} />} right={chevron} last={false} onPress={() => router.push('/processes')} />
        <Row title="Solicitações" detail={openRequests === undefined || company?.closed ? undefined : openRequests === 1 ? '1 aberta' : `${openRequests} abertas`} lead={<Icon name="plus" color={colors.accent} />} right={chevron} last={false} onPress={() => router.push('/requests')} />
        {push !== 'unavailable' && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, minHeight: 60, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Icon name="bell" color={colors.accent} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt weight={700}>Notificações</Txt>
              <Txt size={14} tone="muted">{push === 'blocked' ? 'Bloqueadas nos ajustes do celular' : 'De todas as suas contabilidades, neste celular'}</Txt>
            </View>
            <Switch accessibilityLabel="Notificações" value={push === 'on'} onValueChange={(on) => void switchPush(on)} trackColor={{ true: colors.button }} />
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, minHeight: 60 }}>
          <Icon name="lock" color={colors.accent} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight={700}>Entrar com biometria</Txt>
            <Txt size={14} tone="muted">Digital ou rosto, só neste celular</Txt>
          </View>
          <Switch accessibilityLabel="Entrar com biometria" value={lockOn} onValueChange={(on) => void switchLock(on)} trackColor={{ true: colors.button }} />
        </View>
      </Card>
      <Card>
        <Row title="Sair" detail={active ? `Só da ${active.orgName}, neste celular` : undefined} lead={<Icon name="out" color={colors.accent} />} last onPress={leave} />
      </Card>
      <Txt size={13} tone="muted" style={{ textAlign: 'center' }}>Versão {appVersion}</Txt>
    </ScrollView>
  )
}
