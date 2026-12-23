import '@testing-library/jest-dom'
import { server } from './server'

beforeAll(() => server.listen({ onUnhandledRequest: 'warn' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

// Every browser has Blob.stream; jsdom does not, and Node 22 (the CI) needs it to read a file sent in a form
if (!('stream' in Blob.prototype)) {
  Object.defineProperty(Blob.prototype, 'stream', {
    configurable: true,
    writable: true,
    value(this: Blob) {
      return new ReadableStream<Uint8Array>({
        start: (controller) => new Promise<void>((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error ?? new Error('file not read'))
          reader.onload = () => {
            // readAsArrayBuffer always gives an ArrayBuffer
            controller.enqueue(new Uint8Array(reader.result as ArrayBuffer))
            controller.close()
            resolve()
          }
          reader.readAsArrayBuffer(this)
        }),
      })
    },
  })
}
