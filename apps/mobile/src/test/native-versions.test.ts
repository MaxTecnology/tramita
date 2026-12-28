// A native package may come in by itself, asked for by another one, in a version Expo does not work with. Only the
// native build would tell: `expo install --check` looks at what package.json declares
const expected = jest.requireActual<Record<string, string>>('expo/bundledNativeModules.json')
const { satisfies } = jest.requireActual<{ satisfies: (version: string, range: string) => boolean }>('semver')
const { existsSync, readFileSync } = jest.requireActual<{ existsSync: (p: string) => boolean; readFileSync: (p: string, e: string) => string }>('fs')

it('every native package installed is in the version Expo expects', () => {
  const installed = Object.keys(expected).filter((name) => existsSync(`node_modules/${name}/package.json`))
  const wrong = installed.flatMap((name) => {
    const { version } = JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')) as { version: string }
    return satisfies(version, expected[name] ?? '') ? [] : [`${name} ${version}, expected ${expected[name]}`]
  })
  expect(installed).toContain('react-native-screens')
  expect(wrong).toEqual([])
})
