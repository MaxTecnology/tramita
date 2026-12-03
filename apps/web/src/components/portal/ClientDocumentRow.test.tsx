import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientDocumentRow, type ClientDocument } from './ClientDocumentRow'

const confirmMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: (o: unknown) => confirmMock(o) }))

const base: ClientDocument = {
  name: 'XML DE ENTRADAS', status: 'PENDING', rejectionReason: null,
  fileName: null, fileUrl: null, fileSize: null, uploadedAt: null, clientCanChange: false,
}
const sent: ClientDocument = {
  ...base, status: 'UPLOADED', fileName: 'xml-entradas.zip', fileUrl: 'https://f/x.zip', fileSize: 2_202_009,
  uploadedAt: '2026-12-03T18:40:00.000Z', clientCanChange: true,
}

function renderRow(doc: ClientDocument, closed = false) {
  const handlers = { onUpload: vi.fn(), onRemove: vi.fn(), onNotApplicable: vi.fn() }
  render(<ClientDocumentRow doc={doc} closed={closed} busy={false} {...handlers} />)
  return handlers
}

beforeEach(() => confirmMock.mockReset().mockResolvedValue(true))

describe('documento pedido, visto pelo cliente', () => {
  it('pending: real buttons to send the file or say there is nothing to send', async () => {
    const h = renderRow(base)
    expect(screen.getByRole('button', { name: 'Enviar arquivo' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nada a enviar' }))
    expect(h.onNotApplicable).toHaveBeenCalledWith(true)
  })

  it('sent and still open: the file card with name, size and date, and Trocar / Remover', async () => {
    const h = renderRow(sent)
    expect(screen.getByText('xml-entradas.zip')).toBeInTheDocument()
    expect(screen.getByText(/2,1 MB/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir xml-entradas.zip (abre em nova aba)' })).toHaveAttribute('href', 'https://f/x.zip')
    expect(screen.getByRole('button', { name: 'Trocar o arquivo de "XML DE ENTRADAS"' })).toHaveTextContent('Trocar arquivo')
    await userEvent.click(screen.getByRole('button', { name: 'Remover o arquivo de "XML DE ENTRADAS"' }))
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remover o arquivo "xml-entradas.zip"?' }))
    expect(h.onRemove).toHaveBeenCalled()
  })

  it('removing asks first: cancelling keeps the file', async () => {
    confirmMock.mockResolvedValue(false)
    const h = renderRow(sent)
    await userEvent.click(screen.getByRole('button', { name: /Remover o arquivo/ }))
    expect(h.onRemove).not.toHaveBeenCalled()
  })

  it('the office started: no buttons, and says how to change it', () => {
    renderRow({ ...sent, clientCanChange: false })
    expect(screen.queryByRole('button', { name: /Remover/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Trocar/ })).not.toBeInTheDocument()
    expect(screen.getByText('O escritório já está conferindo. Para trocar o arquivo, fale na conversa.')).toBeInTheDocument()
  })

  it('refused: shows the reason and the file sent, and lets send another', () => {
    renderRow({ ...sent, status: 'REJECTED', rejectionReason: 'Faltou a página 2', clientCanChange: false })
    expect(screen.getByText('Faltou a página 2')).toBeInTheDocument()
    expect(screen.getByText('xml-entradas.zip')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enviar outro arquivo' })).toBeInTheDocument()
  })

  it('a task the office concluded asks for nothing', () => {
    renderRow(base, true)
    expect(screen.getByText('Não precisa mais enviar')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

it('after removing, the focus goes to the row "Enviar arquivo" (not lost on the page)', async () => {
  const props = { closed: false, busy: false, onUpload: vi.fn(), onRemove: vi.fn(), onNotApplicable: vi.fn() }
  const { rerender } = render(<ClientDocumentRow doc={sent} {...props} />)
  await userEvent.click(screen.getByRole('button', { name: /Remover o arquivo/ }))
  rerender(<ClientDocumentRow doc={{ ...base }} {...props} />)
  expect(screen.getByRole('button', { name: 'Enviar arquivo' })).toHaveFocus()
})
