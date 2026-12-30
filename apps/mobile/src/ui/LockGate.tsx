import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, AppState, BackHandler, Keyboard, Platform, StyleSheet, View } from 'react-native'
import * as ScreenCapture from 'expo-screen-capture'
import { StatusBar } from 'expo-status-bar'
import { CoveredContext, isLockOn, loadLock, mustLock, unlock, useLockOn } from '@/lib/lock'
import { getState, signOut, useSession } from '@/lib/session'
import { Button, Notice, Txt } from '@/ui/kit'
import { TramitaSymbol } from '@/ui/Icon'
import { NAVY, useColors } from '@/ui/theme'

// The picture in the list of open apps is taken by the phone, before anything the app could draw. On Android
// hiding it also blocks screenshots: the price of the lock, only for who turned it on
async function hideInOpenApps(hide: boolean): Promise<void> {
  if (Platform.OS === 'android') await (hide ? ScreenCapture.preventScreenCaptureAsync('lock') : ScreenCapture.allowScreenCaptureAsync('lock'))
  else await (hide ? ScreenCapture.enableAppSwitcherProtectionAsync(1) : ScreenCapture.disableAppSwitcherProtectionAsync())
}

// Covers the app when it opens and when it comes back after a while
export function LockGate({ children }: { children: ReactNode }) {
  const colors = useColors()
  const { accounts } = useSession()
  // null: not known yet
  const [locked, setLocked] = useState<boolean | null>(null)
  const [covered, setCovered] = useState(false)
  // Once open, the screens stay under the cover: what was being typed is still there afterwards
  const [opened, setOpened] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const leftAt = useRef<number | null>(null)
  const asking = useRef(false)

  useEffect(() => {
    void loadLock().then(() => setLocked(isLockOn() && getState().accounts.length > 0))
    // Nothing here waits: the phone may freeze the app at any moment after telling it to leave
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setCovered(isLockOn())
        // The phone's own code screen, on Android, also takes the app out of the front
        if (next === 'background' && !asking.current) leftAt.current = Date.now()
        return
      }
      const since = leftAt.current
      leftAt.current = null
      if (isLockOn() && since !== null && mustLock(since, Date.now())) setLocked(true)
      setCovered(false)
    })
    return () => subscription.remove()
  }, [])

  const lockOn = useLockOn()
  useEffect(() => { hideInOpenApps(lockOn).catch(() => undefined) }, [lockOn])
  // Nothing left to protect: the sessions ended while it was locked
  useEffect(() => { if (locked && accounts.length === 0) setLocked(false) }, [locked, accounts])
  // The back button of Android would still move the screens under the cover
  useEffect(() => {
    if (!locked) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => back.remove()
  }, [locked])
  useEffect(() => { if (locked === false) setOpened(true) }, [locked])

  const open = async () => {
    if (asking.current) return
    asking.current = true
    try {
      const result = await unlock()
      if (result === 'ok') {
        setLocked(false)
        setFailed(false)
      }
      setUnavailable(result === 'unavailable')
    } catch {
      setUnavailable(false)
    } finally {
      asking.current = false
    }
  }
  useEffect(() => {
    if (!locked) return
    Keyboard.dismiss()
    void open()
  }, [locked])

  const leave = async () => {
    setLeaving(true)
    setFailed(false)
    try {
      for (const { id } of [...getState().accounts]) await signOut(id)
      setLocked(false)
    } catch {
      setFailed(true)
    } finally {
      setLeaving(false)
    }
  }
  const askToLeave = () => {
    const names = accounts.map((a) => a.orgName).join(', ')
    Alert.alert('Sair de tudo?', `Você vai sair de: ${names}. Para voltar, use o e-mail e a senha.`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: () => void leave() },
    ])
  }

  if (locked === null) return null
  const hidden = locked || covered
  return (
    <View style={{ flex: 1 }}>
      {(opened || !locked) && (
        <View style={{ flex: 1 }} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>
          <CoveredContext value={hidden}>{children}</CoveredContext>
        </View>
      )}
      {hidden && (
        <View style={[StyleSheet.absoluteFill, styles.cover]}>
          <StatusBar style="light" />
          <TramitaSymbol height={92} />
          {locked && (
            <View accessibilityViewIsModal style={[styles.box, { backgroundColor: colors.surface }]}>
              <Txt weight={700} style={{ textAlign: 'center' }}>{unavailable ? 'Este celular não tem mais bloqueio de tela' : 'O Tramita está bloqueado'}</Txt>
              <Txt size={14} tone="muted" style={{ textAlign: 'center' }}>
                {unavailable ? 'Entre de novo com o e-mail e a senha.' : 'Use a biometria ou o código do celular.'}
              </Txt>
              {failed && <Notice>Não foi possível sair. Tente de novo.</Notice>}
              {!unavailable && <Button label="Desbloquear" onPress={() => void open()} />}
              <Button kind="plain" label="Sair e entrar com a senha" busy={leaving} onPress={askToLeave} />
            </View>
          )}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  cover: { backgroundColor: NAVY, alignItems: 'center', justifyContent: 'center', gap: 32, padding: 20 },
  box: { alignSelf: 'stretch', borderRadius: 18, padding: 20, gap: 10 },
})
