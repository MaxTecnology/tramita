import type { ExpoConfig } from 'expo/config'

const NAVY = '#0B1F3F'
const BLUE = '#0B57A4'
const faceIDPermission = 'Usamos o Face ID só para abrir o Tramita neste celular.'

const config: ExpoConfig = {
  name: 'Tramita',
  slug: 'tramita',
  scheme: 'tramita',
  version: '1.0.0',
  orientation: 'portrait',
  // Follows the phone: light or dark
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  // These two never change after the first publication in the stores
  ios: { bundleIdentifier: 'br.com.autohubs.tramita', supportsTablet: false },
  android: {
    package: 'br.com.autohubs.tramita',
    adaptiveIcon: { foregroundImage: './assets/icon-foreground.png', backgroundColor: BLUE },
  },
  plugins: [
    ['expo-router', { root: 'src/app' }],
    ['expo-secure-store', { faceIDPermission, configureAndroidBackup: true }],
    ['expo-local-authentication', { faceIDPermission }],
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 120, backgroundColor: NAVY }],
    'expo-font',
  ],
}

export default config
