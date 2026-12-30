import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'

// On a small phone, or with large text, the top of the screen and the message being typed do not fit together
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(() => Keyboard.isVisible())
  useEffect(() => {
    const subscriptions = [Keyboard.addListener('keyboardDidShow', () => setOpen(true)), Keyboard.addListener('keyboardDidHide', () => setOpen(false))]
    return () => { for (const s of subscriptions) s.remove() }
  }, [])
  return open
}
