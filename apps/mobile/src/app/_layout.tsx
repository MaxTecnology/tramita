import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SplashScreen from 'expo-splash-screen'
import { useFonts } from 'expo-font'
import { PlusJakartaSans_500Medium } from '@expo-google-fonts/plus-jakarta-sans/500Medium'
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold'
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold'
import { PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans/800ExtraBold'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient, useForgetWhoLeft, useIsSupported, useRefreshOnReturn } from '@/lib/queries'
import { loadTheme } from '@/lib/appearance'
import { clearSending } from '@/lib/files'
import '@/lib/uploads'
import { useNoticeTap, usePush } from '@/lib/push'
import { load, useSession } from '@/lib/session'
import { LockGate } from '@/ui/LockGate'
import { TopStrip } from '@/ui/TopStrip'
import { Button, Title, Txt } from '@/ui/kit'
import { useColors } from '@/ui/theme'

void SplashScreen.preventAutoHideAsync()

function Message({ title, children, action }: { title: string; children: string; action?: { label: string; onPress: () => void } }) {
  const colors = useColors()
  return (
    <View style={[styles.message, { backgroundColor: colors.background }]}>
      <Title>{title}</Title>
      <Txt tone="muted">{children}</Txt>
      {action && <Button {...action} />}
    </View>
  )
}

function NoticeTap() {
  useNoticeTap()
  return null
}

function Screens() {
  const { status, activeId } = useSession()
  const supported = useIsSupported()
  const colors = useColors()
  useRefreshOnReturn()
  useForgetWhoLeft()
  usePush()

  if (status === 'loading') return null
  if (!supported) return <Message title="Atualize o Tramita">Esta versão não funciona mais. Baixe a nova na loja de aplicativos do seu celular.</Message>
  if (status === 'failed') {
    return <Message title="Não foi possível abrir" action={{ label: 'Tentar de novo', onPress: () => void load() }}>O celular não liberou o acesso aos dados do Tramita. Você continua conectado.</Message>
  }
  return (
    <LockGate>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={activeId !== null}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="offices" />
          <Stack.Screen name="companies" />
          <Stack.Screen name="document/[id]" />
          <Stack.Screen name="conversation/[id]" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="processes" />
          <Stack.Screen name="requests" />
          <Stack.Screen name="new-request" />
          <Stack.Screen name="profile" />
          <Stack.Screen name="change-password" />
          <Stack.Screen name="process/[id]/index" />
          <Stack.Screen name="process/[id]/[task]" />
        </Stack.Protected>
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="forgot-password" />
      </Stack>
      <TopStrip />
      <NoticeTap />
    </LockGate>
  )
}

export default function RootLayout() {
  const [client] = useState(createQueryClient)
  // Before anything is drawn
  useState(loadTheme)
  const [loaded, error] = useFonts({ PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold })
  const { status } = useSession()
  // Without the font the app opens with the one of the phone
  const ready = (loaded || error !== null) && status !== 'loading'

  useEffect(() => { clearSending(); void load() }, [])
  useEffect(() => { if (ready) SplashScreen.hide() }, [ready])

  if (!ready) return null
  return (
    <QueryClientProvider client={client}>
      <StatusBar style="auto" />
      <Screens />
    </QueryClientProvider>
  )
}

const styles = StyleSheet.create({ message: { flex: 1, justifyContent: 'center', gap: 14, padding: 24 } })
