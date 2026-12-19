import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import { logger } from '@/lib/logger'
import { enqueueNotification, notificationQueue } from '@/lib/queue'
import { documentReaderQueue, enqueueDocumentReader } from '@/lib/document-reader-queue'
import { queueRedis } from '@/lib/redis'
import { passwordResetQueue } from '@/modules/password-links/password-reset.queue'
import { clientImportQueue } from '@/modules/client-imports/client-import.queue'
import { pendingInvitesQueue } from '@/modules/client-users/pending-invites.queue'
import { cleanFinishedJobs, JOB_RETENTION, observeWorker } from './queue-hygiene'

afterEach(() => {
  vi.restoreAllMocks()
})

const DAY = 24 * 60 * 60

describe('jobs do not pile up in Redis', () => {
  it('a notification job is removed a day after done and a week after failing', async () => {
    const add = vi.spyOn(notificationQueue, 'add').mockResolvedValue({} as never)
    await enqueueNotification({ event: 'task.moved', organizationId: 'org', taskId: 'task', metadata: {} })
    expect(add.mock.calls[0][2]).toMatchObject({ attempts: 3, removeOnComplete: { age: DAY }, removeOnFail: { age: 7 * DAY } })
  })

  it('a document reader job has the same retention', async () => {
    const add = vi.spyOn(documentReaderQueue, 'add').mockResolvedValue({} as never)
    await enqueueDocumentReader('doc')
    expect(add.mock.calls[0][2]).toMatchObject(JOB_RETENTION)
  })

  it('cleanFinishedJobs drops what was kept before the retention existed', async () => {
    const queue = { name: 'q', clean: vi.fn().mockResolvedValue(['a', 'b']) }
    await cleanFinishedJobs([queue])
    expect(queue.clean).toHaveBeenCalledWith(DAY * 1000, 10_000, 'completed')
    expect(queue.clean).toHaveBeenCalledWith(7 * DAY * 1000, 10_000, 'failed')
  })

  it('cleanFinishedJobs never stops the worker from starting (Redis error is logged)', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    const queue = { name: 'q', clean: vi.fn().mockRejectedValue(new Error('down')) }
    await expect(cleanFinishedJobs([queue])).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })
})

describe('observeWorker', () => {
  it('an error event is logged instead of crashing the process', () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const worker = observeWorker(new EventEmitter(), 'notification')
    expect(() => worker.emit('error', new Error('redis gone'))).not.toThrow()
    expect(error).toHaveBeenCalledWith({ worker: 'notification', error: 'Error' }, 'queue worker error')
  })

  it('a job that failed its last attempt is logged with the queue and job id', () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const worker = observeWorker(new EventEmitter(), 'notification')
    worker.emit('failed', { id: 'j1', name: 'task.moved', attemptsMade: 3, opts: { attempts: 3 } }, new Error('boom'))
    expect(error).toHaveBeenCalledWith(
      { worker: 'notification', jobId: 'j1', job: 'task.moved', attempts: 3, error: 'Error' },
      'queue job failed',
    )
  })
})

describe('adding a job never hangs a request when Redis is down', () => {
  it('the queues the API adds to use a connection that gives up after one retry', () => {
    expect(queueRedis.options.maxRetriesPerRequest).toBe(1)
    for (const queue of [notificationQueue, documentReaderQueue, passwordResetQueue, clientImportQueue, pendingInvitesQueue]) {
      expect(queue.opts.connection).toBe(queueRedis)
    }
  })

  it('a notification that cannot be queued is logged, never fails what was already saved', async () => {
    vi.spyOn(notificationQueue, 'add').mockRejectedValue(new Error('Connection is closed.'))
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    await expect(enqueueNotification({ event: 'task.moved', organizationId: 'org', taskId: 'task', metadata: {} })).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith({ event: 'task.moved', organizationId: 'org', taskId: 'task', error: 'Error' }, 'notification not queued')
  })
})

