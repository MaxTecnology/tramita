import { describe, it, expect } from 'vitest'
import net from 'node:net'
import axios from 'axios'
import { takeRefused } from './no-network'

describe('testes sem rede externa', () => {
  it('a connection outside the machine is refused at once, by fetch, axios or socket, and noted', async () => {
    await expect(fetch('https://example.com')).rejects.toMatchObject({ cause: { message: 'Tests cannot reach example.com: mock it' } })
    await expect(axios.get('https://example.com')).rejects.toThrow('Tests cannot reach example.com: mock it')
    const error = await new Promise<Error>((resolve) => net.connect(443, 'example.com').on('error', resolve))
    expect(error.message).toBe('Tests cannot reach example.com: mock it')
    // Taken here, or the setup would fail this very test
    expect(takeRefused()).toEqual(Array(3).fill(expect.stringContaining('example.com (testes sem rede externa')))
    expect(takeRefused()).toEqual([])
  })
})
