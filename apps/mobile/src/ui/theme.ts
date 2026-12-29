import { useColorScheme } from 'react-native'

// The colors of the client portal (apps/web/src/index.css, .portal-theme)
const light = {
  background: '#F3F6FB', surface: '#FFFFFF', border: '#DDE5EF', text: '#0B1F3F', muted: '#4A5D78',
  accent: '#0B57A4', button: '#0B57A4', onButton: '#FFFFFF', band: '#0B1F3F', bandActive: '#1B3357', bandMuted: '#C6D3E6',
  infoBg: '#E4EEFA', infoText: '#0B57A4', dangerBg: '#FDEBE8', dangerText: '#B42318',
  warningBg: '#FFF0D4', warningText: '#854A00', successBg: '#DDF4EF', successText: '#0A655A',
}
export type Colors = typeof light
const dark: Colors = {
  background: '#0A1322', surface: '#142036', border: '#2A3A54', text: '#F1F5F9', muted: '#A9B8CD',
  accent: '#8CC0F8', button: '#1767C2', onButton: '#FFFFFF', band: '#0F1D34', bandActive: '#223A60', bandMuted: '#C6D3E6',
  infoBg: '#1B3154', infoText: '#8CC0F8', dangerBg: '#45191A', dangerText: '#FF9C92',
  warningBg: '#43300F', warningText: '#FFCB75', successBg: '#103A36', successText: '#6FE0CF',
}

export const useColors = (): Colors => (useColorScheme() === 'dark' ? dark : light)
export const NAVY = '#0B1F3F'
