import { BlockList, isIP } from 'node:net'

// Internal addresses only: the reverse proxy (Traefik) reaches the API over the Docker network, and
// tests and development over loopback. Nobody on the internet connects from one of these.
const internal = new BlockList()
internal.addSubnet('127.0.0.0', 8, 'ipv4')
internal.addSubnet('10.0.0.0', 8, 'ipv4')
internal.addSubnet('172.16.0.0', 12, 'ipv4')
internal.addSubnet('192.168.0.0', 16, 'ipv4')
internal.addAddress('::1', 'ipv6')
internal.addSubnet('fc00::', 7, 'ipv6')

// Fastify `trustProxy`: believe X-Forwarded-* only from the immediate peer (hop 0), and only when it is
// on the internal network. Whatever the visitor wrote in the header before the proxy added its own
// entry is never reached. A hop count (`trustProxy: 1`) is ignored by Fastify since 5.12: every visitor
// would show up with the proxy's address, sharing one login limit and spoiling the evidence trail.
// No address = the connection is already closed: nothing to validate, nothing trusted.
export function trustedProxy(address: string | undefined, hop: number): boolean {
  if (hop !== 0 || !address) return false
  const version = isIP(address)
  return version !== 0 && internal.check(address, version === 6 ? 'ipv6' : 'ipv4')
}
