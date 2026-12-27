import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppState, StyleSheet, View } from 'react-native'
import { isLockOn, mustLock, unlock } from '@/lib/lock'
import { getState, signOut } from '@/lib/session'
import { Button, Txt } from '@/ui/kit'
import { TramitaSymbol } from '@/ui/Icon'
import { NAVY, useColors } from '@/ui/theme'

async function leaveEverything(): Promise<void> {
  for (const { id } of [...getState().accounts]) await signOut(id)
}

// Covers the app when it opens and when it comes back after a while, and hides it in the list of open apps
export function LockGate({ children }: { children: ReactNode }) {
  const colors = useColors()
  const [locked, setLocked] = useState<boolean | null>(null)
  const [covered, setCovered] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const leftAt = useRef<number | null>(null)

  useEffect(() => {
    // Unreadable: asks, instead of opening
    isLockOn().catch(() => true).then(setLocked)
    const subscription = AppState.addEventListener('change', async (next) => {
      const on = await isLockOn().catch(() => true)
      setCovered(on && AppState.currentState !== 'active')
      if (next === 'background') leftAt.current = Date.now()
      if (next !== 'active') return
      if (on && leftAt.current !== null && mustLock(leftAt.current, Date.now())) setLocked(true)
      leftAt.current = null
    })
    return () => subscription.remove()
  }, [])

  const open = async () => {
    const result = await unlock()
    if (result === 'ok') setLocked(false)
    setUnavailable(result === 'unavailable')
  }
  useEffect(() => { if (locked) void open() }, [locked])

  if (locked === null) return null
  return (
    <View style={{ flex: 1 }}>
      {!locked && children}
      {(locked || covered) && (
        <View style={[StyleSheet.absoluteFill, styles.cover]}>
          <TramitaSymbol height={92} />
          {locked && (
            <View style={[styles.box, { backgroundColor: colors.surface }]}>
              <Txt weight={700} style={{ textAlign: 'center' }}>{unavailable ? 'Este celular não tem mais bloqueio de tela' : 'O Tramita está bloqueado'}</Txt>
              <Txt size={14} tone="muted" style={{ textAlign: 'center' }}>
                {unavailable ? 'Entre de novo com o e-mail e a senha.' : 'Use a biometria ou o código do celular.'}
              </Txt>
              {!unavailable && <Button label="Desbloquear" onPress={open} />}
              <Button kind="plain" label="Sair e entrar com a senha" onPress={() => { void leaveEverything().finally(() => setLocked(false)) }} />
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
