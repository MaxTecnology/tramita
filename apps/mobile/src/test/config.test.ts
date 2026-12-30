import { AndroidConfig, type ExportedConfig } from 'expo/config-plugins'
import config from '../../app.config'

// Up to Android 9 the camera of expo-image-picker refuses to open without it. The library asks for it only there
it('the camera keeps the permission it needs on older Android phones', () => {
  expect(config.android?.blockedPermissions).not.toContain('android.permission.WRITE_EXTERNAL_STORAGE')
})

// The questions of the phone ("Aprovar?", "Sair?") came with the green buttons Android has by default
it('the buttons of the questions of Android have the blue of the app, readable in the dark too', async () => {
  const mods = (config as ExportedConfig).mods?.android
  const run = async (mod: unknown, modResults: unknown) =>
    (await (mod as (c: object) => Promise<{ modResults: AndroidConfig.Resources.ResourceXML }>)({ modResults, modRequest: { nextMod: undefined } })).modResults
  const empty = () => ({ resources: {} })
  expect(AndroidConfig.Colors.getColorsAsObject(await run(mods?.colors, empty()))).toEqual({ colorAccent: '#0B57A4' })
  expect(AndroidConfig.Colors.getColorsAsObject(await run(mods?.colorsNight, empty()))).toEqual({ colorAccent: '#8CC0F8' })
  const styles = await run(mods?.styles, { resources: { style: [{ $: { name: 'AppTheme', parent: 'x' }, item: [] }] } })
  expect(AndroidConfig.Styles.getStylesGroupAsObject(styles, { name: 'AppTheme' })).toEqual({ colorAccent: '@color/colorAccent' })
})
