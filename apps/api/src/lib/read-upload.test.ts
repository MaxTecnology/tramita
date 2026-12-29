import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { multipartOptions, TOO_MANY_PARTS } from './multipart-limits'
import { AppError } from '@/errors/AppError'
import { readUpload } from './read-upload'
import { readMultipartField } from './multipart-fields'
import { multipartBody } from '@/test/multipart'

// Tiny isolated app: the helper is exercised through a real multipart parse, not a mock.
const app = Fastify()

beforeAll(async () => {
  await app.register(multipart, multipartOptions(1024))
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) return reply.status(err.statusCode).send({ message: err.message })
    return reply.status(500).send({ message: String(err) })
  })
  app.post('/required', async (request) => {
    const { file, upload } = await readUpload(request, { maxBytes: 1024 })
    return { ...upload, buffer: undefined, stored: upload.buffer.toString('latin1'), amount: readMultipartField(file, 'amount') }
  })
  app.post('/optional', async (request) => {
    const result = await readUpload(request, { maxBytes: 1024, optional: true })
    return { hasFile: result !== null }
  })
  await app.ready()
})
afterAll(() => app.close())

const post = (url: string, mp: ReturnType<typeof multipartBody>) =>
  app.inject({ method: 'POST', url, headers: mp.headers, payload: mp.body })

describe('readUpload', () => {
  it('a photo is stored without where it was taken; the size stays the one that was sent', async () => {
    // The app compares the size to know whether a lost answer had arrived
    const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 8]), Buffer.from('SECRET'), Buffer.from([0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9])])
    const { body } = await post('/required', multipartBody({}, { filename: 'foto.jpg', content: photo }))
    const saved = JSON.parse(body) as { size: number; stored: string }
    expect(saved.size).toBe(photo.length)
    expect(saved.stored).toHaveLength(photo.length - 10)
    expect(saved.stored).not.toContain('SECRET')
  })

  it('a request with more fields than any form sends is refused with 413 in Portuguese', async () => {
    const fields = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}`, 'x']))
    const res = await post('/required', multipartBody(fields, { filename: 'nota.pdf' }))

    expect(res.statusCode).toBe(413)
    expect(JSON.parse(res.body).message).toBe(TOO_MANY_PARTS)
  })

  it('a second file in the same request is skipped by the parser: only the first one is read', async () => {
    const one = multipartBody({}, { filename: 'a.pdf' })
    const boundary = one.headers['content-type'].split('boundary=')[1]
    const second = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file2"; filename="b.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\r\n`, 'utf8')
    const end = Buffer.from(`--${boundary}--`, 'utf8')
    const body = Buffer.concat([one.body.subarray(0, one.body.length - end.length), second, end])

    const res = await app.inject({ method: 'POST', url: '/required', headers: one.headers, payload: body })

    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ filename: 'a.pdf' })
  })

  it('returns the file with the type decided by the extension, plus fields sent before it', async () => {
    const res = await post('/required', multipartBody({ amount: '10.00' }, { filename: 'nota.xml', contentType: 'text/html', content: '<x/>' }))

    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ filename: 'nota.xml', mimeType: 'application/xml', size: 4, amount: '10.00' })
  })

  it('refuses a forbidden extension with 422 even when the browser declares PDF', async () => {
    const res = await post('/required', multipartBody({}, { filename: 'pagina.html', contentType: 'application/pdf', content: '<script>' }))

    expect(res.statusCode).toBe(422)
    expect(JSON.parse(res.body).message).toBe('Tipo de arquivo não permitido. Envie PDF, imagem, planilha, documento, texto, CSV, XML, OFX ou ZIP.')
  })

  it('file over the limit answers 413 in Portuguese with the limit of the route', async () => {
    const res = await post('/required', multipartBody({}, { filename: 'grande.pdf', content: 'x'.repeat(2048) }))

    expect(res.statusCode).toBe(413)
    expect(JSON.parse(res.body).message).toBe('Arquivo excede o limite de 1KB')
  })

  it('missing file is 400 when required and null when optional', async () => {
    const required = await post('/required', multipartBody({ amount: '1' }))
    const optional = await post('/optional', multipartBody({ amount: '1' }))

    expect(required.statusCode).toBe(400)
    expect(JSON.parse(required.body).message).toBe('Nenhum arquivo enviado')
    expect(JSON.parse(optional.body)).toEqual({ hasFile: false })
  })
})
