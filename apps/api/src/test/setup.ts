import { takeRefused } from './no-network' // first: before anything opens a connection
import { generateKeyPairSync } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { buildApp } from '@/server'

// 32 bytes of zeros in hex — test-only encryption key
process.env.ENCRYPTION_KEY = '0'.repeat(64)

// One app instance, every request from the same IP: the production limit (100/min) would trip
// within big test files. The plugin itself is covered by its env parsing.
process.env.RATE_LIMIT_MAX = '100000'
process.env.RATE_LIMIT_USER_MAX = '100000'
process.env.RATE_LIMIT_LOGIN_MAX = '100000'
process.env.RATE_LIMIT_LOGIN_IP_MAX = '100000'
process.env.RATE_LIMIT_PASSWORD_MAX = '100000'

// Always a dummy, never the one of the .env
process.env.RESEND_API_KEY = 're_test_dummy_key'

// Generate RS256 key pair for tests — must run before any module reads process.env for JWT
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
process.env.JWT_PRIVATE_KEY = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString()
  .replace(/\n/g, '\\n')
process.env.JWT_PUBLIC_KEY = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString()
  .replace(/\n/g, '\\n')

export const app = buildApp()

beforeAll(async () => {
  // Redis uses lazyConnect: true, so we skip explicit connect in tests
  // This avoids requiring a running Redis server for unit tests
  await app.ready()
})

afterAll(async () => {
  await app.close()
  await prisma.$disconnect()
  // What a beforeAll/afterAll of the file tried, after the last test
  expect(takeRefused(), 'external connections: mock the service').toEqual([])
  // Redis never connected in tests (lazyConnect: true), so skip quit
})

afterEach(async () => {
  await prisma.$transaction([
    // ReceivedDocument referencia task/documentModel/attachment/organization/user — precisa sumir
    // antes de todos eles.
    prisma.inAppNotification.deleteMany(),
    prisma.taskApproval.deleteMany(), // references attachments: before them
    prisma.receivedDocument.deleteMany(),
    prisma.notificationLog.deleteMany(),
    prisma.requestAttachment.deleteMany(),
    prisma.request.deleteMany(),
    prisma.taskHistory.deleteMany(),
    prisma.comment.deleteMany(),
    prisma.attachment.deleteMany(),
    prisma.task.deleteMany(),
    // RecurringTaskTemplate/DocumentModel/ObligationType têm organizationId opcional (modelos
    // globais usam null) — não cascadeiam a partir de organization.deleteMany() quando nulos, e
    // precisam sumir antes de obligation_types (FK) e antes de organization (FK não-nula).
    prisma.recurringTaskTemplate.deleteMany(),
    prisma.documentModel.deleteMany(),
    prisma.obligationType.deleteMany(),
    prisma.column.deleteMany(),
    prisma.board.deleteMany(),
    prisma.clientImport.deleteMany(), // rows cascade; before clients (row → client FK)
    prisma.client.deleteMany(),
    // Protocol/ProtocolEvent cascadeiam a partir de task.deleteMany() acima (onDelete: Cascade
    // na FK pra Task, e Protocol->ProtocolEvent). ProtocolCounter não tem relação com Task/
    // Client/User — só com Organization — então precisa de limpeza explícita antes do
    // organization.deleteMany() abaixo, senão a FK organizationId bloqueia o delete.
    prisma.protocolCounter.deleteMany(),
    prisma.user.deleteMany(),
    prisma.notificationConfig.deleteMany(),
    prisma.messageTemplate.deleteMany(),
    prisma.subscriptionHistory.deleteMany(),
    prisma.organization.deleteMany(),
    prisma.plan.deleteMany(),
  ])
  // Redis never connected in tests (lazyConnect: true), so skip flushdb
  expect(takeRefused(), 'external connections: mock the service').toEqual([])
})
