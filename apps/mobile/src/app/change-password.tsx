import { useEffect, useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, errorText, isPassing } from '@/lib/api'
import { PASSWORD_RULES, passwordOk, passwordTooLong } from '@/lib/password'
import { changePassword, useSession } from '@/lib/session'
import { BackButton, Button, Notice, PasswordField, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

export default function ChangePassword() {
  const { activeId, accounts } = useSession()
  if (!activeId) return null
  return <ChangePasswordOf key={activeId} accountId={activeId} orgName={accounts.find((a) => a.id === activeId)?.orgName ?? ''} />
}

function problemOf(current: string, next: string, again: string): string | null {
  if (!current) return 'Digite a senha atual.'
  if (passwordTooLong(next)) return 'A nova senha é longa demais.'
  if (!passwordOk(next)) return 'A nova senha ainda não cumpre todas as regras.'
  return next === again ? null : 'As senhas não coincidem.'
}

// The passwords live only in this screen: not in the drafts, nor in the memory of the requests
function ChangePasswordOf({ accountId, orgName }: { accountId: string; orgName: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/profile'))

  const submit = async () => {
    if (busy) return
    const problem = problemOf(current, next, again)
    setError(problem)
    if (problem) return
    setBusy(true)
    try {
      await changePassword(accountId, current, next)
      Alert.alert('Senha alterada', `Vale para o aplicativo e o portal da ${orgName}. Nos outros aparelhos, entre de novo com a senha nova.`)
      if (here.current) leave()
    } catch (err) {
      // It may have changed before the answer got lost
      const unknown = err instanceof ApiError && isPassing(err)
      setError(unknown ? 'Não deu para confirmar se a senha mudou. Tente de novo: se a senha atual for recusada, a nova já está valendo.' : errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20, gap: 16 }}>
        <BackButton onPress={leave} />
        <View>
          <Title>Trocar senha</Title>
          <Txt size={14} tone="muted">Vale para o aplicativo e o portal da {orgName}</Txt>
        </View>
        <PasswordField label="Senha atual" value={current} onChangeText={setCurrent} editable={!busy} autoComplete="current-password" textContentType="password" maxLength={1000} />
        <PasswordField label="Nova senha" value={next} onChangeText={setNext} editable={!busy} autoComplete="new-password" textContentType="newPassword" maxLength={1000} />
        <View style={{ gap: 6 }}>
          {PASSWORD_RULES.map(({ label, test }) => {
            const met = test(next)
            return (
              <View key={label} accessible accessibilityLabel={`${label}, ${met ? 'cumprida' : 'falta'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: met ? 0 : 1.5, borderColor: colors.muted, backgroundColor: met ? colors.successBg : undefined, alignItems: 'center', justifyContent: 'center' }}>
                  {met && <Icon name="ok" size={13} color={colors.successText} />}
                </View>
                <Txt size={14} tone={met ? 'successText' : 'muted'} style={{ flex: 1 }}>{label}</Txt>
              </View>
            )
          })}
        </View>
        <PasswordField label="Confirmar nova senha" value={again} onChangeText={setAgain} editable={!busy} autoComplete="new-password" textContentType="newPassword" maxLength={1000} />
        {error && <Notice>{error}</Notice>}
        <Button label="Alterar senha" busy={busy} onPress={() => void submit()} />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
