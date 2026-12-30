import { act, screen } from '@testing-library/react-native'
import { renderRouter } from 'expo-router/testing-library'
import { router, type Href } from 'expo-router'
import { StyleSheet } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { load } from '@/lib/session'
import { answerWith, files, vault } from '@/test/helpers'

// The first one loads every screen
jest.setTimeout(20_000)
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))
jest.mock('expo-status-bar', () => ({ ...jest.requireActual('expo-status-bar'), StatusBar: jest.fn(() => null) }))

const NAVY = '#0B1F3F'
const LIGHT = '#F3F6FB'
// The clock and the battery of the phone, and what is behind them
const clock = () => jest.mocked(StatusBar).mock.lastCall?.[0].style
const behind = () => StyleSheet.flatten(screen.getByTestId('top-strip', { includeHiddenElements: true }).props.style).backgroundColor
const go = (place: Href) => act(async () => { router.navigate(place) })

beforeEach(() => {
  vault.clear()
  files.clear()
  answerWith((c) => {
    if (c.path === '/portal/clients') return { status: 200, body: [{ id: 'c-1', name: 'Padaria Central Ltda' }] }
    if (c.path.startsWith('/portal/home')) return { status: 200, body: { todo: [], newDocuments: [] } }
    if (c.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
    if (c.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
    if (c.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
    return { status: 204 }
  })
})

it('the clock of the phone can be read on every screen: white on the navy ones, dark on the light ones', async () => {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  await renderRouter('./src/app', { initialUrl: '/' })
  await screen.findByText('Tudo em dia')
  expect([clock(), behind()]).toEqual(['light', NAVY])
  for (const place of ['/more', '/profile'] as const) {
    await go(place)
    expect([place, clock(), behind()]).toEqual([place, 'auto', LIGHT])
  }
  // Coming back, the screen is the same one as before
  await go('/')
  expect([clock(), behind()]).toEqual(['light', NAVY])
})

it('signing in is a navy screen too, asking for a new password is not', async () => {
  await load()
  await renderRouter('./src/app', { initialUrl: '/' })
  await screen.findByRole('button', { name: 'Entrar' })
  expect([clock(), behind()]).toEqual(['light', NAVY])
  await go('/forgot-password')
  expect([clock(), behind()]).toEqual(['auto', LIGHT])
})
