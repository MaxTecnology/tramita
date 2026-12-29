import { useState } from 'react'
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError } from '@/lib/api'
import { dismissNotice, enterOffice, signIn, useSession, type OfficeChoice } from '@/lib/session'
import { Button, Card, Field, IconBox, Notice, Row, Title, Txt } from '@/ui/kit'
import { Icon, TramitaSymbol } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function SignIn() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { accounts, notice } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [choice, setChoice] = useState<OfficeChoice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (step: () => Promise<OfficeChoice | null | void>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    dismissNotice()
    try {
      const next = await step()
      setPassword('')
      if (next) setChoice(next)
      else router.dismissTo('/')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível entrar. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }
  const submit = () => {
    if (!email.trim() || !password) return setError('Preencha o e-mail e a senha.')
    void run(() => signIn(email, password))
  }
  const back = () => { setChoice(null); setError(null) }

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 20 }}>
        <View style={[styles.band, { backgroundColor: colors.band, paddingTop: insets.top + 32 }]}>
          <TramitaSymbol height={84} />
          <Txt size={34} weight={800} style={{ color: '#FFFFFF' }}>Tramita</Txt>
        </View>
        <View style={styles.body}>
          {choice ? (
            <>
              <Title style={{ fontSize: 24, lineHeight: 32 }}>Em qual contabilidade?</Title>
              <Txt size={15} tone="muted">Seu e-mail e senha abrem mais de uma. Depois você troca com um toque.</Txt>
              {error && <Notice>{error}</Notice>}
              <Card>
                {choice.accounts.map((account, i) => (
                  <Row
                    key={account.id}
                    title={account.orgName ?? 'Contabilidade'}
                    lead={<IconBox name="home" />}
                    right={<Icon name="chevron" size={18} color={colors.muted} />}
                    last={i === choice.accounts.length - 1}
                    onPress={() => void run(() => enterOffice(choice.choiceToken, account.id))}
                  />
                ))}
              </Card>
              <Button kind="plain" label="Voltar" onPress={back} />
            </>
          ) : (
            <>
              <Title style={{ fontSize: 24, lineHeight: 32 }}>Entre na sua conta</Title>
              <Txt size={15} tone="muted">Use o e-mail em que você recebeu o convite da sua contabilidade.</Txt>
              {(error ?? notice) && <Notice tone={error ? 'danger' : 'warning'}>{error ?? notice}</Notice>}
              <Field label="E-mail" value={email} onChangeText={setEmail} inputMode="email" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="username" maxLength={254} />
              <Field label="Senha" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" onSubmitEditing={submit} returnKeyType="go" maxLength={1000} />
              <Button label="Entrar" busy={busy} onPress={submit} />
              <Button kind="plain" label="Esqueci minha senha" onPress={() => router.push({ pathname: '/forgot-password', params: { email: email.trim() } })} />
              {accounts.length > 0 && <Button kind="plain" label="Voltar" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  band: { alignItems: 'center', gap: 14, paddingBottom: 32, borderBottomLeftRadius: 34, borderBottomRightRadius: 34 },
  body: { padding: 20, gap: 16 },
})
