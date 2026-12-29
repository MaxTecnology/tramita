import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText, send } from '@/lib/api'
import { BackButton, Button, Field, Notice, Title, Txt } from '@/ui/kit'
import { useColors } from '@/ui/theme'

// The answer is the same whether the e-mail is registered or not
export default function ForgotPassword() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ email?: string | string[] }>()
  const [email, setEmail] = useState(typeof params.email === 'string' ? params.email : '')
  const [missing, setMissing] = useState(false)
  const asking = useMutation({ mutationFn: (to: string) => send('/auth/password/forgot', { method: 'POST', body: { email: to } }) })
  const validity = useQuery({ queryKey: ['link-validity'], queryFn: () => send<{ resetMinutes: number }>('/auth/password/link-validity') })
  const minutes = validity.data?.resetMinutes ?? 60
  const back = () => router.dismissTo('/sign-in')
  const submit = () => {
    const to = email.trim()
    setMissing(!to)
    if (to && !asking.isPending) asking.mutate(to)
  }
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20, gap: 16 }}>
        <BackButton onPress={back} />
        {asking.isSuccess ? (
          <>
            <Title>Confira seu e-mail</Title>
            <Txt>{`Se ${asking.variables} estiver cadastrado no Tramita, enviamos um link para você criar uma nova senha. Ele vale por ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'} e só pode ser usado uma vez.`}</Txt>
            <Txt tone="muted">Depois de criar a senha, volte aqui e entre com ela.</Txt>
            <Txt size={14} tone="muted">Não chegou em alguns minutos? Olhe a caixa de spam ou peça à sua contabilidade para conferir o e-mail cadastrado.</Txt>
            <Button label="Voltar para entrar" onPress={back} />
          </>
        ) : (
          <>
            <Title>Esqueceu a senha?</Title>
            <Txt tone="muted">Enviamos um link para você criar uma nova senha.</Txt>
            <Field label="E-mail" value={email} onChangeText={setEmail} editable={!asking.isPending} inputMode="email" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="username" maxLength={254} onSubmitEditing={submit} returnKeyType="send" />
            {(missing || asking.isError) && <Notice>{missing ? 'Digite o e-mail que você usa para entrar.' : errorText(asking.error)}</Notice>}
            <Button label="Enviar link" busy={asking.isPending} onPress={submit} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
