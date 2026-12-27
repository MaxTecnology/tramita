import { useEffect, useState } from 'react'
import { Alert, ScrollView, Switch, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appVersion } from '@/lib/api'
import { isLockOn, turnLockOff, turnLockOn } from '@/lib/lock'
import { signOut, useSession } from '@/lib/session'
import { Card, Row, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function More() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const queries = useQueryClient()
  const { accounts, activeId } = useSession()
  const active = accounts.find((a) => a.id === activeId)
  const [lockOn, setLockOn] = useState(false)
  useEffect(() => { isLockOn().then(setLockOn, () => undefined) }, [])

  const changeLock = async (on: boolean) => {
    try {
      if (!on) await turnLockOff()
      else {
        const result = await turnLockOn()
        if (result === 'unavailable') Alert.alert('Biometria indisponível', 'Cadastre a digital, o rosto ou um código nos ajustes do celular e tente de novo.')
        if (result !== 'ok') return
      }
      setLockOn(on)
    } catch {
      Alert.alert('Não foi possível mudar', 'Tente de novo.')
    }
  }

  const leave = () => {
    if (!active) return
    Alert.alert(`Sair da ${active.orgName}?`, 'Para voltar, você vai precisar do e-mail e da senha.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair',
        style: 'destructive',
        onPress: () => {
          signOut(active.id)
            .then(() => queries.removeQueries({ queryKey: [active.id] }))
            .catch(() => Alert.alert('Não foi possível sair', 'Tente de novo.'))
        },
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
        <Row title="Minhas contabilidades" detail="Trocar ou entrar em outra" lead={<Icon name="swap" color={colors.accent} />} right={chevron} last={false} onPress={() => router.push('/offices')} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, minHeight: 60 }}>
          <Icon name="lock" color={colors.accent} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight={700}>Entrar com biometria</Txt>
            <Txt size={14} tone="muted">Digital ou rosto, só neste celular</Txt>
          </View>
          <Switch accessibilityLabel="Entrar com biometria" value={lockOn} onValueChange={(on) => void changeLock(on)} trackColor={{ true: colors.button }} />
        </View>
      </Card>
      <Card>
        <Row title="Sair" detail={active ? `Só da ${active.orgName}, neste celular` : undefined} lead={<Icon name="out" color={colors.accent} />} last onPress={leave} />
      </Card>
      <Txt size={13} tone="muted" style={{ textAlign: 'center' }}>Versão {appVersion}</Txt>
    </ScrollView>
  )
}
