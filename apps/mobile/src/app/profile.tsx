import { useState } from 'react'
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { chooseTheme, THEMES, useTheme, type Theme } from '@/lib/appearance'
import { dropSent, setDraft, useDraft } from '@/lib/drafts'
import { formatPhone } from '@/lib/format'
import { useProfile, useSaveProfile, type Profile } from '@/lib/profile'
import { useSession } from '@/lib/session'
import { BackButton, Button, Card, Chip, Field, Notice, Row, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function ProfileScreen() {
  const { activeId, accounts } = useSession()
  if (!activeId) return null
  return <ProfileOf key={activeId} accountId={activeId} orgName={accounts.find((a) => a.id === activeId)?.orgName ?? ''} />
}

function ProfileOf({ accountId, orgName }: { accountId: string; orgName: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const profile = useProfile(accountId)
  const theme = useTheme()
  const pick = (next: Theme) => {
    try { chooseTheme(next) } catch { Alert.alert('Não foi possível guardar', 'A aparência volta ao que era quando o aplicativo for fechado.') }
  }
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20, gap: 16 }}>
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/more'))} />
        <View>
          <Title>Meus dados</Title>
          <Txt size={14} tone="muted">Cliente da {orgName}</Txt>
        </View>
        {profile.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
        {profile.isError && !profile.data && (
          <>
            <Notice>{errorText(profile.error)}</Notice>
            <Button label="Tentar de novo" onPress={() => void profile.refetch()} />
          </>
        )}
        {profile.data && <Form accountId={accountId} profile={profile.data} />}
        <Card>
          <Row title="Trocar senha" detail="Pede a senha atual" lead={<Icon name="lock" color={colors.accent} />} right={<Icon name="chevron" size={18} color={colors.muted} />} last onPress={() => router.push('/change-password')} />
        </Card>
        <View style={{ gap: 8 }}>
          <Txt size={15} weight={700} tone="muted" accessibilityRole="header">Aparência</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {THEMES.map((t) => <Chip key={t.id} label={t.label} selected={t.id === theme} onPress={() => pick(t.id)} />)}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

// What was typed and not saved is kept while the app is open
function Form({ accountId, profile }: { accountId: string; profile: Profile }) {
  const nameKey = `${accountId}/profile/name`
  const phoneKey = `${accountId}/profile/phone`
  const name = useDraft(nameKey) ?? profile.name
  const phone = useDraft(phoneKey) ?? formatPhone(profile.phone ?? '')
  const [missing, setMissing] = useState(false)
  const saving = useSaveProfile(accountId, (sent) => { dropSent(nameKey, sent.name); dropSent(phoneKey, sent.phone) })
  const change = (key: string) => (text: string) => {
    setDraft(key, text)
    setMissing(false)
    saving.reset()
  }
  const save = () => {
    if (!name.trim()) return setMissing(true)
    saving.mutate({ name, phone })
  }
  return (
    <View style={{ gap: 16 }}>
      <Field label="Nome" value={name} onChangeText={change(nameKey)} editable={!saving.isPending} autoComplete="name" textContentType="name" autoCapitalize="words" maxLength={200} />
      <Field label="E-mail (não pode ser alterado)" value={profile.email} editable={false} />
      <Field label="Telefone" value={phone} onChangeText={change(phoneKey)} editable={!saving.isPending} inputMode="tel" autoComplete="tel" textContentType="telephoneNumber" maxLength={40} placeholder="(82) 99999-9999" />
      {(missing || saving.isError) && <Notice>{missing ? 'Digite o seu nome.' : errorText(saving.error)}</Notice>}
      {saving.isSuccess && <Notice tone="success">Dados salvos.</Notice>}
      <Button label="Salvar alterações" busy={saving.isPending} onPress={save} />
    </View>
  )
}
