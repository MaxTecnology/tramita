const { connect } = jest.requireActual<{ connect: (port: number, host: string) => unknown }>('net')

it('no test leaves the machine, not even after Expo puts its own fetch in place', async () => {
  require('expo')
  await expect(fetch('http://127.0.0.1:9/')).rejects.toThrow('not answered by the test')
  expect(() => connect(9, '127.0.0.1')).toThrow('leave the machine')
})
