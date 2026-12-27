// apps/api/prisma/e2e-seed.ts
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { createHash, randomBytes } from 'node:crypto'

const dbUrl = process.env.DATABASE_URL ?? ''
// The database name itself must end in _test (a host, user or password containing "_test" does not count)
const dbName = (() => { try { return new URL(dbUrl).pathname.replace(/^\//, '') } catch { return '' } })()
if (!dbName.endsWith('_test') || process.env.NODE_ENV === 'production') {
  throw new Error(
    'e2e-seed.ts só pode rodar contra um banco de teste (DATABASE_URL precisa apontar para um banco cujo nome contenha "_test", e NODE_ENV não pode ser "production"). ' +
    `DATABASE_URL atual: ${dbUrl.replace(/:[^:@]+@/, ':***@')}`,
  )
}

const prisma = new PrismaClient()

async function main() {
  // Depende do seed base (prisma/seed.ts) já ter rodado antes — usa o plano
  // "Pro" criado lá. A org G2A só existe em banco de teste/E2E, nunca em
  // produção — por isso fica isolada aqui em vez de em prisma/seed.ts.
  const plan = await prisma.plan.findFirstOrThrow({ where: { name: 'Pro' } })

  const org = await prisma.organization.upsert({
    where: { slug: 'g2a' },
    update: {},
    create: {
      name: 'G2A Contabilidade',
      slug: 'g2a',
      email: 'contato@g2a.com.br',
      planId: plan.id,
      subscriptionStatus: 'ACTIVE',
    },
  })

  const admin = await prisma.user.upsert({
    where: { email: 'admin@g2a.com.br' },
    update: {},
    create: {
      name: 'Admin G2A',
      email: 'admin@g2a.com.br',
      passwordHash: await bcrypt.hash('G2A@Admin2025', 10),
      passwordSetAt: new Date(),
      role: 'ORG_ADMIN',
      organizationId: org.id,
    },
  })

  const department = await prisma.department.upsert({
    where: { organizationId_name: { organizationId: org.id, name: 'Geral' } },
    update: {},
    create: { name: 'Geral', organizationId: org.id },
  })

  // Remove stale E2E data to guarantee a clean slate
  await prisma.clientImport.deleteMany({ where: { organizationId: org.id } })
  await prisma.portalInviteRun.deleteMany({ where: { organizationId: org.id } })
  await prisma.templateImport.deleteMany({ where: { organizationId: org.id } })
  const staleBoards = await prisma.board.findMany({
    where: { organizationId: org.id, title: 'Processo E2E' },
    select: { id: true },
  })
  // Tasks first: a column with tasks cannot be deleted (FK RESTRICT); the task's own rows go with it
  const deleteBoards = async (ids: string[]) => {
    await prisma.task.deleteMany({ where: { column: { boardId: { in: ids } } } })
    await prisma.board.deleteMany({ where: { id: { in: ids } } })
  }
  await deleteBoards(staleBoards.map((b) => b.id))
  const e2eClientNames = ['Cliente E2E', 'Carteira E2E A', 'Carteira E2E B', 'Cliente Cadastro E2E']
  // Recurring system boards and anything else attached to the E2E clients
  const otherBoards = await prisma.board.findMany({
    where: { organizationId: org.id, client: { name: { in: e2eClientNames } } },
    select: { id: true },
  })
  await deleteBoards(otherBoards.map((b) => b.id))
  await prisma.protocol.deleteMany({ where: { organizationId: org.id, client: { name: { in: e2eClientNames } } } })
  await prisma.clientAssignment.deleteMany({ where: { client: { name: { in: e2eClientNames }, organizationId: org.id } } })
  await prisma.clientUserAccess.deleteMany({ where: { client: { name: { in: e2eClientNames }, organizationId: org.id } } })
  // Service requests made by the specs (portal "Solicitar serviço")
  await prisma.request.deleteMany({ where: { organizationId: org.id, client: { name: { in: e2eClientNames } } } })
  await prisma.client.deleteMany({
    where: { name: { in: e2eClientNames }, organizationId: org.id },
  })
  // Client user created through the client form spec
  await prisma.clientUser.deleteMany({ where: { email: 'cadastro-e2e@g2a.com.br', organizationId: org.id } })

  // Login do cliente final acontece via ClientUser (não mais via Client.email/passwordHash,
  // removidos pela migration 20260921210000_client_users) — o portal autentica contra
  // ClientUser e escopa o acesso via ClientUserAccess (cliente + departamento).
  // Cadastro completo (código do ERP, CNPJ válido, endereço de PJ) e o departamento "Geral"
  // atendendo o cliente com o admin como responsável — as invariantes de cobertura de
  // departamentos valem pros dados do E2E também.
  const client = await prisma.client.create({
    data: {
      name: 'Cliente E2E',
      organizationId: org.id,
      codigo: 'E2E-001',
      clientType: 'PJ',
      cnpj: '11222333000181',
      cep: '57312675',
      estado: 'AL',
      cidade: 'Arapiraca',
      ibgeCityCode: 2700300,
      bairro: 'Centro',
      logradouro: 'Rua E2E',
      numero: '100',
    },
  })

  await prisma.clientAssignment.create({
    data: { clientId: client.id, departmentId: department.id, userId: admin.id },
  })

  const clientUser = await prisma.clientUser.upsert({
    where: { email_organizationId: { email: 'cliente@g2a.com.br', organizationId: org.id } },
    update: { phone: '5582999990000' },
    create: {
      name: 'Cliente E2E',
      email: 'cliente@g2a.com.br',
      phone: '5582999990000',
      passwordHash: await bcrypt.hash('Cliente@2025', 10),
      passwordSetAt: new Date(),
      organizationId: org.id,
    },
  })

  await prisma.clientUserAccess.upsert({
    where: {
      clientUserId_clientId_departmentId: {
        clientUserId: clientUser.id,
        clientId: client.id,
        departmentId: department.id,
      },
    },
    update: {},
    create: { clientUserId: clientUser.id, clientId: client.id, departmentId: department.id },
  })

  // A client of two offices with the same e-mail and password: the login asks which one to enter
  const secondOffice = await prisma.organization.upsert({
    where: { slug: 'meridiano-e2e' },
    update: {},
    create: { name: 'Meridiano Contabilidade', slug: 'meridiano-e2e', email: 'contato@meridiano.exemplo.com.br', planId: plan.id, subscriptionStatus: 'ACTIVE' },
  })
  for (const organizationId of [org.id, secondOffice.id]) {
    await prisma.clientUser.upsert({
      where: { email_organizationId: { email: 'dois-escritorios@exemplo.com.br', organizationId } },
      update: {},
      create: { name: 'Ana Ribeiro', email: 'dois-escritorios@exemplo.com.br', passwordHash: await bcrypt.hash('Mesma@2026', 10), passwordSetAt: new Date(), organizationId },
    })
  }

  // Someone invited to the portal who has not created the password yet: the e2e opens the invite
  // link with this known token (each run starts with the invite open again)
  const invited = await prisma.clientUser.upsert({
    where: { email_organizationId: { email: 'convite-e2e@g2a.com.br', organizationId: org.id } },
    update: { isActive: true, passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 10), passwordSetAt: null },
    create: { name: 'Convidada E2E', email: 'convite-e2e@g2a.com.br', passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 10), organizationId: org.id },
  })
  await prisma.clientUserAccess.upsert({
    where: { clientUserId_clientId_departmentId: { clientUserId: invited.id, clientId: client.id, departmentId: department.id } },
    update: {},
    create: { clientUserId: invited.id, clientId: client.id, departmentId: department.id },
  })
  await prisma.passwordLink.deleteMany({ where: { clientUserId: invited.id } })
  await prisma.passwordLink.create({
    data: {
      kind: 'INVITE',
      clientUserId: invited.id,
      tokenHash: createHash('sha256').update('e2e-convite-token').digest('hex'),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  })

  // Registered without an invite (as the client import does): "Convite não enviado" in the portal list
  const neverInvited = await prisma.clientUser.upsert({
    where: { email_organizationId: { email: 'sem-convite-e2e@g2a.com.br', organizationId: org.id } },
    update: { isActive: true, passwordSetAt: null },
    create: { name: 'Sem Convite E2E', email: 'sem-convite-e2e@g2a.com.br', passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 10), organizationId: org.id },
  })
  await prisma.clientUserAccess.upsert({
    where: { clientUserId_clientId_departmentId: { clientUserId: neverInvited.id, clientId: client.id, departmentId: department.id } },
    update: {},
    create: { clientUserId: neverInvited.id, clientId: client.id, departmentId: department.id },
  })
  await prisma.passwordLink.deleteMany({ where: { clientUserId: neverInvited.id } })

  // Create board with 3 columns and 2 tasks in the first column
  const board = await prisma.board.create({
    data: {
      title: 'Processo E2E',
      organizationId: org.id,
      clientId: client.id,
      columns: {
        create: [
          {
            title: 'Pendente',
            position: 0,
            statusEffect: 'NONE',
            color: '#6B7280',
            tasks: {
              create: [
                {
                  title: 'Abertura de empresa',
                  position: 0,
                  priority: 'HIGH',
                  status: 'OPEN',
                  tags: [],
                  creatorId: admin.id,
                  departmentId: department.id,
                },
                {
                  title: 'Inscrição estadual',
                  position: 1,
                  priority: 'MEDIUM',
                  status: 'OPEN',
                  tags: [],
                  creatorId: admin.id,
                  departmentId: department.id,
                },
              ],
            },
          },
          { title: 'Em andamento', position: 1, statusEffect: 'NONE', color: '#3B82F6' },
          { title: 'Concluído', position: 2, statusEffect: 'DONE', color: '#10B981' },
        ],
      },
    },
  })

  // Payment guide sent to the client (portal "Documentos recebidos" / "Marcar como pago")
  const firstTask = await prisma.task.findFirstOrThrow({ where: { column: { boardId: board.id } }, orderBy: { position: 'asc' } })
  await prisma.task.update({ where: { id: firstTask.id }, data: { visibleToClient: true } })
  await prisma.protocol.create({
    data: {
      organizationId: org.id, number: `E2E-${Date.now()}`, clientId: client.id, taskId: firstTask.id,
      title: 'Guia DAS E2E', content: 'Guia de teste', createdById: admin.id,
      requiresPayment: true, amount: '1234.56', dueDate: new Date(Date.UTC(2030, 0, 20)),
    },
  })

  // Staff of the office belongs to departments (visibility by department). Every E2E staff member is
  // in "Geral"; reruns keep them active, back in Geral, seeing their colleagues.
  const staff = async (email: string, name: string) => {
    const user = await prisma.user.upsert({
      where: { email },
      update: { isActive: true, name, organizationId: org.id, role: 'ORG_MEMBER', seesDepartmentWork: true },
      create: { name, email, passwordHash: await bcrypt.hash('Equipe@2025', 10), passwordSetAt: new Date(), role: 'ORG_MEMBER', organizationId: org.id },
    })
    await prisma.userDepartment.upsert({
      where: { userId_departmentId: { userId: user.id, departmentId: department.id } },
      update: {},
      create: { userId: user.id, departmentId: department.id },
    })
    return user
  }
  // "Assumir": Ausente E2E has an open task, Cobertura E2E covers the absence
  const ausente = await staff('ausente-e2e@g2a.com.br', 'Ausente E2E')
  await staff('cobertura-e2e@g2a.com.br', 'Cobertura E2E')
  // Prova: a member disregards (with a reason) and sees the lock; only the admin reconsiders
  await staff('prova-e2e@g2a.com.br', 'Prova E2E')
  // Configurações: a manager only sees what a manager can open
  const manager = await staff('gestor-e2e@g2a.com.br', 'Gestor E2E')
  await prisma.user.update({ where: { id: manager.id }, data: { role: 'ORG_MANAGER' } })

  // Monthly document request (portal "Enviar documentos"): recurring task of the current month
  const now = new Date()
  const competence = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const recurringBoard = await prisma.board.create({
    data: {
      title: 'Tarefas Recorrentes (sistema)', organizationId: org.id, clientId: client.id, type: 'RECURRING_SYSTEM',
      columns: {
        create: [{
          title: 'Recorrentes', position: 0, statusEffect: 'NONE',
          tasks: {
            create: [{
              title: 'Apuração E2E', position: 0, priority: 'MEDIUM', status: 'BLOCKED', tags: [], creatorId: admin.id,
              departmentId: department.id, assigneeId: admin.id, visibleToClient: true, competence,
              documentRequirements: { create: [{ name: 'Extrato bancário E2E', position: 0 }] },
            }, {
              title: 'Conferência E2E', position: 1, priority: 'MEDIUM', status: 'OPEN', tags: [], creatorId: admin.id,
              departmentId: department.id, assigneeId: ausente.id, visibleToClient: false, competence,
            }],
          },
        }],
      },
    },
    include: { columns: true },
  })

  // Conversation and client approval (notification center): "Folha E2E" has an office message the
  // client has not read and a preview waiting for approval; "Décimo terceiro E2E" has a preview the
  // office closes without the portal. Approvals are seeded (no upload to the real bucket from E2E).
  await prisma.inAppNotification.deleteMany({ where: { recipientClientUserId: clientUser.id } })
  await prisma.inAppNotification.deleteMany({ where: { recipientUserId: admin.id } })
  const competenceParam = competence.toISOString().slice(0, 7)
  for (const [title, approvalTitle, comment] of [
    ['Folha E2E', 'Prévia da folha E2E', 'Segue a prévia da folha, confere por favor?'],
    ['Décimo terceiro E2E', 'Prévia do 13º E2E', null],
  ] as const) {
    const task = await prisma.task.create({
      data: {
        title, position: 2, priority: 'MEDIUM', status: 'OPEN', tags: [], creatorId: admin.id, columnId: recurringBoard.columns[0].id,
        departmentId: department.id, assigneeId: admin.id, visibleToClient: true, competence,
      },
    })
    const file = await prisma.attachment.create({
      data: { taskId: task.id, filename: 'previa-e2e.pdf', mimeType: 'application/pdf', size: 8, storageKey: `e2e/${task.id}/previa-e2e.pdf`, uploadedBy: admin.id },
    })
    await prisma.taskApproval.create({
      data: { taskId: task.id, organizationId: org.id, title: approvalTitle, attachmentId: file.id, requestedById: admin.id, requestedAt: new Date(Date.now() - 2 * 86_400_000) },
    })
    if (comment) {
      await prisma.comment.create({ data: { taskId: task.id, content: comment, authorType: 'USER', userId: admin.id } })
      await prisma.inAppNotification.create({
        data: {
          organizationId: org.id, recipientClientUserId: clientUser.id, type: 'TASK_COMMENT', title: `Novo comentário do escritório em "${title}"`,
          body: comment, link: `/portal/send?competence=${competenceParam}&task=${task.id}`, taskId: task.id, clientId: client.id, actorName: 'Admin G2A',
        },
      })
    }
  }

  // Transfer of responsibilities: "Saída E2E" serves two clients and leaves the office
  const leaving = await staff('saida-e2e@g2a.com.br', 'Saída E2E')
  await staff('destino-e2e@g2a.com.br', 'Destino E2E')
  const portfolioUser = await prisma.clientUser.upsert({
    where: { email_organizationId: { email: 'carteira-e2e@g2a.com.br', organizationId: org.id } },
    update: { isActive: true },
    create: { name: 'Carteira E2E', email: 'carteira-e2e@g2a.com.br', passwordHash: await bcrypt.hash('Cliente@2025', 10), passwordSetAt: new Date(), organizationId: org.id },
  })
  for (const [name, codigo, cnpj] of [['Carteira E2E A', 'E2E-101', '55101101000140'], ['Carteira E2E B', 'E2E-102', '55102202000136']]) {
    const c = await prisma.client.create({ data: { name, codigo, cnpj, organizationId: org.id, clientType: 'PJ', estado: 'AL', cidade: 'Arapiraca', ibgeCityCode: 2700300 } })
    await prisma.clientAssignment.create({ data: { clientId: c.id, departmentId: department.id, userId: leaving.id } })
    await prisma.clientUserAccess.create({ data: { clientUserId: portfolioUser.id, clientId: c.id, departmentId: department.id } })
  }

  // Robot per delivery: "Simples E2E" has "Guia DAS E2E" checked by the robot (obligation DAS-E2E,
  // org model anchored on "Guia E2E Tramita" — the fixture PDFs in apps/web/e2e/fixtures)
  const dasE2E = await prisma.obligationType.findFirst({ where: { organizationId: org.id, code: 'DAS-E2E' } })
    ?? await prisma.obligationType.create({ data: { organizationId: org.id, code: 'DAS-E2E', name: 'DAS E2E' } })
  await prisma.documentModel.deleteMany({ where: { organizationId: org.id, name: 'Modelo DAS E2E' } })
  await prisma.documentModel.create({
    data: {
      organizationId: org.id, obligationTypeId: dasE2E.id, name: 'Modelo DAS E2E',
      definicao: {
        tipoImposto: 'DAS-E2E',
        ancoras: [{ texto: 'Guia E2E Tramita', pagina: 1, x: 0.1, y: 0.05 }],
        zonas: [
          { campo: 'cnpj', pagina: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.02, tipo: 'cnpj' },
          { campo: 'competencia', pagina: 1, x: 0.1, y: 0.15, w: 0.3, h: 0.02, tipo: 'competencia' },
        ],
      },
    },
  })
  await prisma.task.create({
    data: {
      title: 'Simples E2E', position: 4, priority: 'MEDIUM', status: 'OPEN', tags: [], creatorId: admin.id, columnId: recurringBoard.columns[0].id,
      departmentId: department.id, assigneeId: admin.id, visibleToClient: true, competence,
      deliverables: { create: [{ name: 'Guia DAS E2E (robô)', position: 0, obligationTypeId: dasE2E.id }] },
    },
  })

  // OS and processes: models, a late standalone OS and a process whose second OS waits for the first
  await prisma.processTemplate.deleteMany({ where: { organizationId: org.id, name: { in: ['Abertura E2E'] } } })
  await prisma.oSModel.deleteMany({ where: { organizationId: org.id, name: { in: ['Recálculo DAS E2E', 'Certidão E2E', 'Consulta E2E', 'Registro E2E'] } } })
  const osModel = (name: string, data: object = {}) => prisma.oSModel.create({
    data: { organizationId: org.id, departmentId: department.id, name, deadlineBusinessDays: 3, usableStandalone: true, usableInProcess: true, ...data },
  })
  await osModel('Recálculo DAS E2E', { requiresCompetence: true })
  const certidao = await osModel('Certidão E2E')
  const consulta = await osModel('Consulta E2E', { usableStandalone: false })
  const registro = await osModel('Registro E2E', { usableStandalone: false })
  await prisma.processTemplate.create({
    data: {
      organizationId: org.id, name: 'Abertura E2E', departmentId: department.id, deadlineBusinessDays: 20, clientCanRequest: true,
      columns: { create: [{ title: 'Andamento', position: 0, statusEffect: 'OPEN' }, { title: 'Concluído', position: 1, statusEffect: 'DONE' }] },
    },
  })
  const services = await prisma.board.create({
    data: {
      title: 'Ordens de Serviço (sistema)', organizationId: org.id, clientId: client.id, type: 'SERVICE_SYSTEM',
      columns: { create: [{ title: 'Abertas', position: 0, statusEffect: 'OPEN' }, { title: 'Concluídas', position: 1, statusEffect: 'DONE' }] },
    },
    include: { columns: { orderBy: { position: 'asc' } } },
  })
  await prisma.task.create({
    data: {
      title: 'OS atrasada E2E', position: 0, priority: 'MEDIUM', status: 'OPEN', tags: [], creatorId: admin.id, columnId: services.columns[0].id,
      departmentId: department.id, assigneeId: admin.id, visibleToClient: true, osModelId: certidao.id, deadlineBusinessDays: 3,
      releasedAt: new Date('2026-01-02T12:00:00Z'), targetDate: new Date('2026-01-07T00:00:00Z'),
    },
  })
  const processBoard = await prisma.board.create({
    data: {
      title: 'Abertura ACME E2E', organizationId: org.id, clientId: client.id, type: 'PROCESS', deadlineBusinessDays: 20,
      columns: { create: [{ title: 'Andamento', position: 0, statusEffect: 'OPEN' }, { title: 'Concluído', position: 1, statusEffect: 'DONE' }] },
    },
    include: { columns: { orderBy: { position: 'asc' } } },
  })
  const step = (title: string, osModelId: string, position: number, released: boolean) => prisma.task.create({
    data: {
      title, position, priority: 'MEDIUM', status: 'OPEN', tags: [], creatorId: admin.id, columnId: processBoard.columns[0].id,
      departmentId: department.id, assigneeId: admin.id, visibleToClient: true, osModelId, deadlineBusinessDays: 3,
      releasedAt: released ? new Date() : null, targetDate: released ? new Date(Date.now() + 5 * 86_400_000) : null,
    },
  })
  const consultaTask = await step('Consulta E2E', consulta.id, 0, true)
  const registroTask = await step('Registro E2E', registro.id, 1, false)
  await prisma.taskDependency.create({ data: { taskId: registroTask.id, dependsOnTaskId: consultaTask.id } })

  console.log('E2E seed concluído: org G2A + admin@g2a.com.br + cliente@g2a.com.br (ClientUser) + board "Processo E2E" + guia "Guia DAS E2E" + pedido mensal + carteira "Saída E2E"')
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
