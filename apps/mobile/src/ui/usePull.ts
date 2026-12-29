import { useState } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useColors } from '@/ui/theme'

// The indicator is only for who pulled the screen: lists that refresh by themselves would make it jump
export function usePull(refresh: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const onRefresh = () => {
    setRefreshing(true)
    void refresh().finally(() => setRefreshing(false))
  }
  return { refreshing, onRefresh, tintColor: colors.accent, progressViewOffset: insets.top }
}
