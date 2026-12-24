// In-memory stand-in for Backblaze B2 (S3 API), only for the e2e: the API uploads from the server, so
// mocking the browser is not enough. Covers what apps/api/src/lib/b2.ts calls; anything else is a 501.
import { createServer } from 'node:http'

const port = Number(process.env.E2E_STORAGE_PORT)
const objects = new Map()

const NO_VERSIONS = '<?xml version="1.0" encoding="UTF-8"?><ListVersionsResult><IsTruncated>false</IsTruncated></ListVersionsResult>'
const NO_SUCH_KEY = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>'

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost')
  const reply = (status, body = '', type = 'application/xml') => res.writeHead(status, { 'Content-Type': type }).end(body)

  if (pathname === '/health') return reply(200, 'ok', 'text/plain')

  if (req.method === 'PUT' && !req.headers['content-encoding']?.includes('aws-chunked')) {
    objects.set(pathname, { body: await readBody(req), type: req.headers['content-type'] })
    return res.writeHead(200, { ETag: '"e2e"' }).end()
  }
  // An unversioned bucket: deleteFile then falls back to a plain DELETE
  if (req.method === 'GET' && searchParams.has('versions')) return reply(200, NO_VERSIONS)
  if (req.method === 'GET') {
    const object = objects.get(pathname)
    return object ? reply(200, object.body, object.type) : reply(404, NO_SUCH_KEY)
  }
  if (req.method === 'DELETE') {
    objects.delete(pathname)
    return res.writeHead(204).end()
  }
  return reply(501)
}).listen(port, '127.0.0.1')
