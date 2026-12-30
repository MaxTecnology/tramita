import { useWindowDimensions, type ColorValue } from 'react-native'
import { Tabs } from 'expo-router/js-tabs'
import { useUnread } from '@/lib/conversations'
import { useSession } from '@/lib/session'
import { Icon, type IconName } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

const tab = (title: string, icon: IconName) => ({ title, tabBarIcon: ({ color }: { color: ColorValue }) => <Icon name={icon} color={color} /> })

export default function TabsLayout() {
  const colors = useColors()
  // Five names fit only if the label also takes the padding of its button (the margin below), and in the narrowest phones smaller
  const narrow = useWindowDimensions().width < 360
  const unread = useUnread(useSession().activeId ?? '')
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        // The bar does not grow with the text of the phone: larger, the names were cut
        tabBarAllowFontScaling: false,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarLabelStyle: { fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: narrow ? 10 : 11, marginHorizontal: -5 },
        tabBarItemStyle: narrow && { paddingHorizontal: 0 },
      }}
    >
      <Tabs.Screen name="index" options={tab('Início', 'home')} />
      <Tabs.Screen name="documents" options={tab('Documentos', 'doc')} />
      <Tabs.Screen name="send" options={tab('Enviar', 'up')} />
      <Tabs.Screen
        name="conversations"
        options={{
          ...tab('Conversas', 'chat'),
          tabBarBadge: unread || undefined,
          tabBarAccessibilityLabel: unread > 0 ? `Conversas, ${unread === 1 ? '1 não lida' : `${unread} não lidas`}` : 'Conversas',
        }}
      />
      <Tabs.Screen name="more" options={tab('Mais', 'more')} />
    </Tabs>
  )
}
