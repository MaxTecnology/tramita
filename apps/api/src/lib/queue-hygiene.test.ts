import { EventEmitter } from 'node:events'
import { Queue, UnrecoverableError } from 'bullmq'
import { vi } from 'vitest'
import { logger } from '@/lib/logger'
import { dropLegacyNotificationQueue, noticeQueue, queueNotice } from '@/lib/queue'
import { documentReaderQueue, enqueueDocumentReader } from '@/lib/document-reader-queue'
import { queueRedis } from '@/lib/redis'
import { passwordResetQueue } from '@/modules/password-links/password-reset.queue'
import { clientImportQueue } from '@/modules/client-imports/client-import.queue'
import { inviteRunsQueue } from '@/modules/client-users/pending-invites.queue'
import { inviteRenewalQueue } from '@/modules/password-links/invite-renewal.queue'
import { cleanFinishedJobs, JOB_RETENTION, observeWorker } from './queue-hygiene'

afterEach(() => {
  vi.restoreAllMocks()
})

const DAY = 24 * 60 * 60

describe('jobs do not pile up in Redis', () => {
  // The notice lives in the database: a finished job left there would block the next one with the same id
  it('a notice job carries only the id and leaves Redis as soon as it ends', async () => {
    const add = vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
    await queueNotice('n1')
    expect(add).toHaveBeenCalledWith('notice', { noticeId: 'n1' }, { jobId: 'notice-n1', removeOnComplete: true, removeOnFail: true })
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

  it('cleanFinishedJobs keeps going while a batch comes back full (old backlog past 10 000 jobs)', async () => {
    const full = Array.from({ length: 10_000 }, (_, i) => String(i))
    const clean = vi.fn()
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce(['last'])
      .mockResolvedValue([])
    await cleanFinishedJobs([{ name: 'q', clean }])
    expect(clean.mock.calls.filter((c) => c[2] === 'completed')).toHaveLength(2)
    expect(clean.mock.calls.filter((c) => c[2] === 'failed')).toHaveLength(1)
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

  it('a job that fails for good with attempts left (unrecoverable, stalled too often) is logged too', () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const worker = observeWorker(new EventEmitter(), 'document-reader')
    worker.emit('failed', { id: 'j2', name: 'read', attemptsMade: 1, opts: { attempts: 3 } }, new UnrecoverableError('job stalled more than allowable limit'))
    expect(error).toHaveBeenCalledWith(
      { worker: 'document-reader', jobId: 'j2', job: 'read', attempts: 1, error: 'UnrecoverableError' },
      'queue job failed',
    )
  })

  it('an attempt that will be retried is not logged as a failure', () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const worker = observeWorker(new EventEmitter(), 'notification')
    worker.emit('failed', { id: 'j3', name: 'task.moved', attemptsMade: 1, opts: { attempts: 3 } }, new Error('boom'))
    expect(error).not.toHaveBeenCalled()
  })
})

describe('adding a job never hangs a request when Redis is down', () => {
  it('the queues the API adds to use a connection that gives up after one retry', () => {
    expect(queueRedis.options.maxRetriesPerRequest).toBe(1)
    for (const queue of [noticeQueue, documentReaderQueue, passwordResetQueue, clientImportQueue, inviteRunsQueue, inviteRenewalQueue]) {
      expect(queue.opts.connection).toBe(queueRedis)
    }
  })
})

// Nothing adds to it since 2026-12-23, so its retention (applied when a job ends) would never run again
describe('fila antiga de avisos', () => {
  const legacy = new Queue('notification-queue', { connection: queueRedis })
  const keys = () => queueRedis.keys('bull:notification-queue:*')
  afterEach(async () => { await legacy.obliterate({ force: true }) })
  afterAll(async () => { await legacy.close() })

  it('leaves Redis with the finished jobs, which carry names and comment texts', async () => {
    const job = await legacy.add('task.moved', { commentText: 'Oi' })
    // Finished, as the worker leaves it
    await queueRedis.lrem('bull:notification-queue:wait', 0, job.id!)
    await queueRedis.zadd('bull:notification-queue:completed', Date.now(), job.id!)
    await dropLegacyNotificationQueue()
    expect(await keys()).toEqual([])
  })

  it('no such queue: nothing to do, nothing logged', async () => {
    await legacy.obliterate({ force: true })
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    await dropLegacyNotificationQueue()
    expect(await keys()).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  it('a job still waiting is never thrown away in silence: kept and logged', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    await legacy.add('task.moved', {})
    await dropLegacyNotificationQueue()
    expect(await legacy.getWaitingCount()).toBe(1)
    expect(warn).toHaveBeenCalledWith({ left: 1 }, 'old notification queue kept: it still has jobs')
  })

  it('a Redis problem never stops the worker from starting', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    vi.spyOn(Queue.prototype, 'getJobCounts').mockRejectedValue(new Error('down'))
    await expect(dropLegacyNotificationQueue()).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith({ error: 'Error' }, 'could not remove the old notification queue')
  })
})
