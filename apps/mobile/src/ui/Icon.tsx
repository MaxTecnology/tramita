import type { ColorValue } from 'react-native'
import Svg, { Path } from 'react-native-svg'

const PATHS = {
  home: 'M3 11l9-7 9 7v9H3z M9 20v-6h6v6',
  doc: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6',
  up: 'M12 16V4 M7 9l5-5 5 5 M4 16v4h16v-4',
  more: 'M4 7h16 M4 12h16 M4 17h16',
  swap: 'M7 4L3 8l4 4 M3 8h14 M17 12l4 4-4 4 M21 16H7',
  chevron: 'M9 5l7 7-7 7',
  chat: 'M4 5h16v11H10l-5 4v-4H4z',
  back: 'M15 5l-7 7 7 7',
  steps: 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
  ok: 'M5 12l5 5 9-10',
  plus: 'M12 5v14 M5 12h14',
  lock: 'M6 11h12v9H6z M8 11V8a4 4 0 018 0v3',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4z M10 21h4',
  person: 'M12 12a4 4 0 100-8 4 4 0 000 8z M4 21a8 8 0 0116 0',
  out: 'M10 4H5v16h5 M15 8l4 4-4 4 M9 12h10',
}
export type IconName = keyof typeof PATHS

export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color: ColorValue }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
      <Path d={PATHS[name]} stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function TramitaSymbol({ height, color = '#FFFFFF' }: { height: number; color?: string }) {
  return (
    <Svg height={height} width={(height * 336) / 361} viewBox="-2 -2 336 361" accessible={false}>
      <Path fill={color} d="M0 0H332C332 23.2 313.2 42 290 42H45V80H332C332 103.2 313.2 122 290 122H150V357H105V122H0Z" />
      <Path fill={color} d="M178 200C178 176.8 196.8 157 220 157H332C332 180.2 313.2 200 290 200Z" />
      <Path fill={color} d="M178 237H224V357H178Z" />
    </Svg>
  )
}
