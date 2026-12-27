import net from 'node:net'

// The test process opens no TCP/TLS connection outside the machine: a forgotten mock is refused at once, instead
// of reaching a real service (storage, e-mail, billing) or hanging until the timeout. The code often swallows that
// error, so the setup also fails the test (takeRefused). Not covered: the Prisma engine and child processes.
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1)$/
let refused: string[] = []
const connect = net.Socket.prototype.connect

// The attempts since the last call
export function takeRefused(): string[] {
  const taken = refused
  refused = []
  return taken
}

function hostOf(args: unknown[]): string | undefined {
  // net.connect hands over its arguments already normalized: [[options, callback]]
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof first === 'object' && first !== null && 'host' in first && typeof first.host === 'string') return first.host
  return typeof first === 'number' && typeof args[1] === 'string' ? args[1] : undefined
}

net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const host = hostOf(args)
  if (host === undefined || LOCAL.test(host)) return Reflect.apply(connect, this, args)
  refused.push(`${host} (${expect.getState().currentTestName ?? 'outside a test'})`)
  process.nextTick(() => this.destroy(new Error(`Tests cannot reach ${host}: mock it`)))
  return this
}
