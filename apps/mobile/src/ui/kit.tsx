import { useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type TextProps } from 'react-native'
import { useColors, type Colors } from '@/ui/theme'
import { Icon, type IconName } from '@/ui/Icon'

const FONT = { 500: 'PlusJakartaSans_500Medium', 600: 'PlusJakartaSans_600SemiBold', 700: 'PlusJakartaSans_700Bold', 800: 'PlusJakartaSans_800ExtraBold' } as const

export function Txt({ size = 16, weight = 500, tone = 'text', style, ...props }: TextProps & { size?: number; weight?: keyof typeof FONT; tone?: keyof Colors }) {
  const colors = useColors()
  return <Text {...props} style={[{ fontFamily: FONT[weight], fontSize: size, lineHeight: Math.round(size * 1.35), color: colors[tone] }, style]} />
}

export const Title = (props: TextProps & { tone?: keyof Colors }) => <Txt size={28} weight={800} accessibilityRole="header" {...props} />

export function Button({ label, onPress, busy = false, kind = 'primary' }: { label: string; onPress: () => void; busy?: boolean; kind?: 'primary' | 'plain' }) {
  const colors = useColors()
  const primary = kind === 'primary'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, primary ? { backgroundColor: colors.button } : null, { opacity: pressed ? 0.8 : 1 }]}
    >
      {busy ? <ActivityIndicator color={primary ? colors.onButton : colors.accent} /> : <Txt weight={700} tone={primary ? 'onButton' : 'accent'}>{label}</Txt>}
    </Pressable>
  )
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: 6 }}>
      <Txt size={14} weight={600}>{label}</Txt>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...props}
        style={[styles.field, { borderColor: focused ? colors.accent : colors.border, backgroundColor: colors.surface, color: colors.text }]}
      />
    </View>
  )
}

export function Notice({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'warning' }) {
  const colors = useColors()
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: tone === 'danger' ? colors.dangerBg : colors.warningBg }]}>
      <Txt size={15} weight={600} tone={tone === 'danger' ? 'dangerText' : 'warningText'}>{children}</Txt>
    </View>
  )
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  const colors = useColors()
  return (
    <View style={{ gap: 8 }}>
      {title && <Txt size={15} weight={700} tone="muted" accessibilityRole="header">{title}</Txt>}
      <View style={[styles.card, { backgroundColor: colors.surface }]}>{children}</View>
    </View>
  )
}

export function Row({ lead, title, detail, late = false, right, last, onPress, hint, selected }: {
  lead?: ReactNode; title: string; detail?: string; late?: boolean; right?: ReactNode; last: boolean; onPress?: () => void; hint?: string; selected?: boolean
}) {
  const colors = useColors()
  return (
    <Pressable
      accessible
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={[title, detail].filter(Boolean).join(', ')}
      accessibilityHint={hint}
      accessibilityState={selected === undefined ? undefined : { selected }}
      disabled={!onPress}
      onPress={onPress}
      style={[styles.row, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]}
    >
      {lead}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt weight={700}>{title}</Txt>
        {detail && <Txt size={14} tone={late ? 'dangerText' : 'muted'}>{detail}</Txt>}
      </View>
      {right}
    </Pressable>
  )
}

export function IconBox({ name, bg = 'infoBg', color = 'infoText' }: { name: IconName; bg?: keyof Colors; color?: keyof Colors }) {
  const colors = useColors()
  return <View style={[styles.leaf, { backgroundColor: colors[bg] }]}><Icon name={name} color={colors[color]} /></View>
}

export const styles = StyleSheet.create({
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  field: { minHeight: 54, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 16, fontFamily: FONT[500], fontSize: 16 },
  notice: { borderRadius: 14, padding: 14 },
  card: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, minHeight: 60 },
  leaf: { width: 50, minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
})
