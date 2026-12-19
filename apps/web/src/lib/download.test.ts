import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import { downloadFile } from './download'

describe('downloadFile', () => {
  const revoke = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:file'), revokeObjectURL: revoke })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: new Blob(['x']),
      headers: { 'content-disposition': 'attachment; filename="linhas-com-erro.xlsx"' },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    revoke.mockReset()
  })

  it('keeps the file address alive after the click, so the browser can still start the download', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    await downloadFile('/clients/import/x/errors.xlsx', 'arquivo.xlsx')

    expect(click).toHaveBeenCalledTimes(1)
    expect(revoke).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:file')
  })
})
