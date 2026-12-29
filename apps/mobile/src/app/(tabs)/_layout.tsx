import type { ColorValue } from 'react-native'
import { Tabs } from 'expo-router/js-tabs'
import { Icon, type IconName } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

const tab = (title: string, icon: IconName) => ({ title, tabBarIcon: ({ color }: { color: ColorValue }) => <Icon name={icon} color={color} /> })

export default function TabsLayout() {
  const colors = useColors()
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarLabelStyle: { fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 11 },
      }}
    >
      <Tabs.Screen name="index" options={tab('Início', 'home')} />
      <Tabs.Screen name="documents" options={tab('Documentos', 'doc')} />
      <Tabs.Screen name="more" options={tab('Mais', 'more')} />
    </Tabs>
  )
}
