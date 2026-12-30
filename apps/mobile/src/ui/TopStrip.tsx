import { View } from 'react-native'
import { usePathname } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useColors } from '@/ui/theme'

// The screens that start with the navy band
const NAVY_TOP = ['/', '/sign-in']

// What is behind the clock and the battery of the phone. The screens scroll under it: without this, over the text
export function TopStrip() {
  const colors = useColors()
  const navy = NAVY_TOP.includes(usePathname())
  return (
    <>
      <StatusBar style={navy ? 'light' : 'auto'} />
      <View testID="top-strip" pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: useSafeAreaInsets().top, backgroundColor: navy ? colors.band : colors.background }} />
    </>
  )
}
