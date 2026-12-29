import { useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type TextProps } from 'react-native'
import { useColors, type Colors } from '@/ui/theme'
import { Icon, type IconName } from '@/ui/Icon'

const FONT = { 500: 'PlusJakartaSans_500Medium', 600: 'PlusJakartaSans_600SemiBold', 700: 'PlusJakartaSans_700Bold', 800: 'PlusJakartaSans_800ExtraBold' } as const

export function Txt({ size = 16, weight = 500, tone = 'text', style, ...props }: TextProps & { size?: number; weight?: keyof typeof FONT; tone?: keyof Colors }) {
  const colors = useColors()
  return <Text {...props} style={[{ fontFamily: FONT[weight], fontSize: size, lineHeight: Math.round(size * 1.35), color: colors[tone] }, style]} />
}

export const Title = (props: TextProps & { tone?: keyof Colors }) => <Txt size={28} weight={800} accessibilityRole="header" {...props} />

// name: what the screen reader says, when the label alone would repeat on the screen
export function Button({ label, name = label, onPress, busy = false, kind = 'primary', align = 'center' }: { label: string; name?: string; onPress: () => void; busy?: boolean; kind?: 'primary' | 'plain' | 'outline'; align?: 'center' | 'start' }) {
  const colors = useColors()
  const primary = kind === 'primary'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, primary && { backgroundColor: colors.button }, kind === 'outline' && { borderWidth: 1.5, borderColor: colors.border }, align === 'start' && { alignSelf: 'flex-start', paddingHorizontal: 0 }, { opacity: pressed ? 0.8 : 1 }]}
    >
      {busy ? <ActivityIndicator color={primary ? colors.onButton : colors.accent} /> : <Txt weight={700} tone={primary ? 'onButton' : 'accent'}>{label}</Txt>}
    </Pressable>
  )
}

export function Field({ label, action, ...props }: TextInputProps & { label: string; action?: ReactNode }) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Txt size={14} weight={600}>{label}</Txt>
        {action}
      </View>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...props}
        style={[styles.field, props.multiline && styles.multiline, { borderColor: focused ? colors.accent : colors.border, backgroundColor: colors.surface, color: props.editable === false ? colors.muted : colors.text }]}
      />
    </View>
  )
}

export function PasswordField({ label, ...props }: TextInputProps & { label: string }) {
  const [shown, setShown] = useState(false)
  // The phone keeps a picture of the screen for the list of open apps
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => { if (next !== 'active') setShown(false) })
    return () => subscription.remove()
  }, [])
  const toggle = (
    <Pressable accessibilityRole="button" accessibilityLabel={`${shown ? 'Ocultar' : 'Mostrar'} ${label.toLowerCase()}`} onPress={() => setShown(!shown)} hitSlop={12}>
      <Txt size={14} weight={700} tone="accent">{shown ? 'Ocultar' : 'Mostrar'}</Txt>
    </Pressable>
  )
  return <Field label={label} action={toggle} {...props} secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} />
}

export function Notice({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'warning' | 'success' | 'neutral' }) {
  const colors = useColors()
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: colors[TONES[tone].bg] }]}>
      <Txt size={15} weight={600} tone={TONES[tone].text}>{children}</Txt>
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

// says: what is only drawn in right and below, for the screen reader. label: when what it reads goes in another order
export function Row({ lead, title, detail, late = false, right, below, says, label, last, onPress, selected }: {
  lead?: ReactNode; title: string; detail?: string; late?: boolean; right?: ReactNode; below?: ReactNode; says?: string; label?: string; last: boolean; onPress?: () => void; selected?: boolean
}) {
  const colors = useColors()
  const read = label ?? [title, detail, says].filter(Boolean).join(', ')
  const style = [styles.row, !last && { borderBottomWidth: 1, borderBottomColor: colors.border }]
  const content = (
    <>
      {lead}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt weight={700}>{title}</Txt>
        {detail && <Txt size={14} tone={late ? 'dangerText' : 'muted'}>{detail}</Txt>}
        {below}
      </View>
      {right}
    </>
  )
  // A row only to read is not a disabled button
  if (!onPress) return <View accessible accessibilityLabel={read} style={style}>{content}</View>
  return (
    <Pressable accessible accessibilityRole="button" accessibilityLabel={read} accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress} style={style}>
      {content}
    </Pressable>
  )
}

export function IconBox({ name, bg = 'infoBg', color = 'infoText' }: { name: IconName; bg?: keyof Colors; color?: keyof Colors }) {
  const colors = useColors()
  return <View style={[styles.leaf, { backgroundColor: colors[bg] }]}><Icon name={name} color={colors[color]} /></View>
}

export type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral'
export const TONES: Record<Tone, { bg: keyof Colors; text: keyof Colors }> = {
  success: { bg: 'successBg', text: 'successText' },
  danger: { bg: 'dangerBg', text: 'dangerText' },
  warning: { bg: 'warningBg', text: 'warningText' },
  info: { bg: 'infoBg', text: 'infoText' },
  neutral: { bg: 'background', text: 'muted' },
}
export function Tag({ tone, children }: { tone: Tone; children: string }) {
  const colors = useColors()
  return <View style={[styles.tag, { backgroundColor: colors[TONES[tone].bg] }]}><Txt size={13} weight={700} tone={TONES[tone].text}>{children}</Txt></View>
}

export function Count({ children }: { children: number | string }) {
  const colors = useColors()
  return <View style={[styles.count, { backgroundColor: colors.button }]}><Txt size={13} weight={700} tone="onButton">{children}</Txt></View>
}

export function Progress({ value }: { value: number }) {
  const colors = useColors()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.background, overflow: 'hidden' }}>
        <View style={{ width: `${value}%`, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
      </View>
      <Txt size={14} weight={700}>{value}%</Txt>
    </View>
  )
}

// A Card for lists that may be long: each item draws its own piece of it
export function ListItem({ first, last, children }: { first: boolean; last: boolean; children: ReactNode }) {
  const colors = useColors()
  const top = first ? 18 : 0
  const bottom = last ? 18 : 0
  return <View style={{ backgroundColor: colors.surface, paddingHorizontal: 16, borderTopLeftRadius: top, borderTopRightRadius: top, borderBottomLeftRadius: bottom, borderBottomRightRadius: bottom }}>{children}</View>
}

export function Chip({ label, name, icon, selected, onPress }: { label: string; name?: string; icon?: IconName; selected?: boolean; onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={name ?? label} accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress}
      style={[styles.chip, { backgroundColor: selected ? colors.button : colors.surface, borderColor: selected ? colors.button : colors.border }]}
    >
      {icon ? <Icon name={icon} size={18} color={colors.accent} /> : <Txt size={15} weight={600} tone={selected ? 'onButton' : 'text'}>{label}</Txt>}
    </Pressable>
  )
}

export function BackButton({ onPress }: { onPress: () => void }) {
  const colors = useColors()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={onPress} style={styles.back}>
      <Icon name="back" size={22} color={colors.accent} />
      <Txt weight={700} tone="accent">Voltar</Txt>
    </Pressable>
  )
}

export const styles = StyleSheet.create({
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  field: { minHeight: 54, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 16, fontFamily: FONT[500], fontSize: 16 },
  multiline: { paddingVertical: 14, minHeight: 78, maxHeight: 140, textAlignVertical: 'top' },
  notice: { borderRadius: 14, padding: 14 },
  card: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, minHeight: 60 },
  tag: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  count: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  chip: { minHeight: 44, borderRadius: 22, borderWidth: 1, paddingHorizontal: 12, justifyContent: 'center' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, alignSelf: 'flex-start', paddingRight: 12 },
  leaf: { width: 50, minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
})
