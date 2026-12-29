import config from '../../app.config'

// Up to Android 9 the camera of expo-image-picker refuses to open without it. The library asks for it only there
it('the camera keeps the permission it needs on older Android phones', () => {
  expect(config.android?.blockedPermissions).not.toContain('android.permission.WRITE_EXTERNAL_STORAGE')
})
