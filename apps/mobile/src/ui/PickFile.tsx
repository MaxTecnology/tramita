import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { discard, pick, PickError, type Picked, type Source } from '@/lib/files'
import { Button, Notice } from '@/ui/kit'

const SOURCES: [Source, string][] = [['camera', 'Tirar foto'], ['gallery', 'Escolher da galeria'], ['file', 'Escolher arquivo']]

// name: for the screen reader, when several of these are on the same screen. onPicking: a photo takes a while to be
// ready, and whoever sends it together with something else has to wait for it
export function PickFile({ label, name, kind, busy, onPicked, onPicking }: { label: string; name?: string; kind?: 'primary' | 'plain' | 'outline'; busy?: boolean; onPicked: (file: Picked) => void; onPicking?: (picking: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState<Source | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The phone refuses a second one while the first is open
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const choose = async (source: Source) => {
    if (running.current) return
    running.current = true
    setPicking(source)
    onPicking?.(true)
    setError(null)
    try {
      const file = await pick(source)
      if (!file) return
      // The screen closed under the camera: nobody would know about this file
      if (!mounted.current) return discard(file)
      setOpen(false)
      onPicked(file)
    } catch (e) {
      setError(e instanceof PickError ? e.message : 'Não foi possível abrir. Tente de novo.')
    } finally {
      running.current = false
      setPicking(null)
      onPicking?.(false)
    }
  }

  return (
    <View style={{ gap: 8 }}>
      {error && <Notice>{error}</Notice>}
      {!open && <Button kind={kind} label={label} name={name} busy={busy} onPress={() => { setError(null); setOpen(true) }} />}
      {open && SOURCES.map(([source, text]) => <Button key={source} kind="outline" label={text} busy={picking === source} onPress={() => void choose(source)} />)}
      {open && !picking && <Button kind="plain" label="Cancelar" onPress={() => { setError(null); setOpen(false) }} />}
    </View>
  )
}
