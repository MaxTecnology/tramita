import type { ExpoConfig } from 'expo/config'
import { AndroidConfig, withAndroidColors, withAndroidColorsNight, withAndroidStyles, type ConfigPlugin } from 'expo/config-plugins'

const NAVY = '#0B1F3F'
const BLUE = '#0B57A4'
const faceIDPermission = 'Usamos o Face ID só para abrir o Tramita neste celular.'

const app: ExpoConfig = {
  name: 'Tramita',
  slug: 'tramita',
  scheme: 'tramita',
  version: '1.0.0',
  orientation: 'portrait',
  // Follows the phone: light or dark
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  // No web version: without this, `expo export --platform all` asks for one
  platforms: ['ios', 'android'],
  // These two never change after the first publication in the stores
  ios: {
    bundleIdentifier: 'br.com.autohubs.tramita',
    supportsTablet: false,
    // Without encryption only the local network, for development
    infoPlist: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true } },
  },
  android: {
    package: 'br.com.autohubs.tramita',
    // From the Firebase project; without it Android receives no push
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
    // Asked by libraries for functions the app does not use. WRITE_EXTERNAL_STORAGE stays: the camera needs it up to Android 9
    blockedPermissions: ['android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_EXTERNAL_STORAGE'],
    adaptiveIcon: { foregroundImage: './assets/icon-foreground.png', backgroundColor: BLUE },
  },
  plugins: [
    ['expo-router', { root: 'src/app', sitemap: false }],
    ['expo-secure-store', { faceIDPermission, configureAndroidBackup: true }],
    ['expo-local-authentication', { faceIDPermission }],
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 120, backgroundColor: NAVY }],
    'expo-font',
    ['expo-image-picker', {
      cameraPermission: 'Usamos a câmera para fotografar os documentos que você envia ao escritório.',
      photosPermission: 'Usamos suas fotos só para enviar ao escritório as que você escolher.',
      microphonePermission: false,
    }],
    ['expo-notifications', { icon: './assets/icon-foreground.png', color: BLUE, defaultChannel: 'default' }],
  ],
  // Which project the push belongs to. Not a secret; without it the app hides everything about notifications
  extra: { eas: { projectId: process.env.EAS_PROJECT_ID } },
}

const { assignColorValue } = AndroidConfig.Colors
const { assignStylesValue, getAppThemeGroup } = AndroidConfig.Styles

// The color Android gives to the buttons of its own dialogs. Expo has no option for it, and does not load a second
// TypeScript file from here
const withAccentColor: ConfigPlugin<{ light: string; dark: string }> = (config, { light, dark }) => {
  const day = withAndroidColors(config, (c) => {
    c.modResults = assignColorValue(c.modResults, { name: 'colorAccent', value: light })
    return c
  })
  const night = withAndroidColorsNight(day, (c) => {
    c.modResults = assignColorValue(c.modResults, { name: 'colorAccent', value: dark })
    return c
  })
  return withAndroidStyles(night, (c) => {
    c.modResults = assignStylesValue(c.modResults, { add: true, parent: getAppThemeGroup(), name: 'colorAccent', value: '@color/colorAccent' })
    return c
  })
}

// The accent of src/ui/theme.ts, which the config cannot read
export default withAccentColor(app, { light: BLUE, dark: '#8CC0F8' })
