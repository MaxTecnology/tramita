import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileText, Inbox, SlidersHorizontal } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatBRL } from '@/lib/money'
import { formatDateOnlyUTC, isPastDateOnlyUTC, formatCompetence } from '@/lib/dates'
import { Button } from '@/components/ui/button'
import { ChoiceGroup } from '@/components/ui/choice-group'
import { Empty, Leaf, PortalPage, portalField, Row, Tag } from '@/components/portal/ui'
import { usePortalClient } from './Layout'
import { documentState, STATE_UI, type ReceivedDocument } from './receivedDocuments'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

export default function ReceivedDocuments() {
  const { clientId } = usePortalClient()
  const [params, setParams] = useSearchParams()
  const situacao = params.get('situacao') ?? ''
  const [search, setSearch] = useState('')
  const [competence, setCompetence] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  // Phone only: the filters open on demand
  const [showFilters, setShowFilters] = useState(false)

  const departmentsQuery = useQuery<{ id: string; name: string }[]>({
    queryKey: ['portal-departments', clientId],
    queryFn: () => api.get('/portal/departments', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
  const { data: departments = [] } = departmentsQuery
  const docsQuery = useQuery<ReceivedDocument[]>({
    queryKey: ['portal-protocols', clientId, situacao, search, competence, departmentId],
    queryFn: () => api.get('/portal/protocols', {
      params: {
        clientId,
        ...(search ? { search } : {}),
        ...(competence ? { competence } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(situacao === 'a-pagar' ? { paymentStatus: 'unpaid' } : situacao === 'pagos' ? { paymentStatus: 'paid' } : {}),
      },
    }).then((r) => r.data),
    enabled: !!clientId,
  })
  const { data: docs = [], isLoading } = docsQuery

  const filtering = [competence, departmentId].filter(Boolean).length

  return (
    <PortalPage
      title="Documentos"
      subtitle="Guias e arquivos que o escritório enviou"
      actions={(
        <Button variant="outline" className="gap-2 md:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
          <SlidersHorizontal size={16} aria-hidden /> Filtros{filtering > 0 && `, ${filtering}`}
        </Button>
      )}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <label className="flex-1 text-[13px] font-medium text-muted-foreground">
          Buscar
          <input type="search" placeholder="Nome do documento" value={search} onChange={(e) => setSearch(e.target.value)} className={cn(portalField, 'mt-1.5')} />
        </label>
        <div className={cn('flex-col gap-3 md:flex md:flex-[2] md:flex-row', showFilters ? 'flex' : 'hidden')}>
          <label className="flex-1 text-[13px] font-medium text-muted-foreground">
            Competência
            <input type="month" value={competence} onChange={(e) => setCompetence(e.target.value)} className={cn(portalField, 'mt-1.5')} />
          </label>
          {departments.length > 1 && (
            <label className="flex-1 text-[13px] font-medium text-muted-foreground">
              Departamento
              <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={cn(portalField, 'mt-1.5')}>
                <option value="">Todos os departamentos</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          )}
        </div>
      </div>
      <ChoiceGroup
        label="Situação"
        variant="pills"
        value={situacao}
        onChange={(v) => setParams(v ? { situacao: v } : {})}
        options={[{ value: '', label: 'Todos' }, { value: 'a-pagar', label: 'A pagar' }, { value: 'pagos', label: 'Pagos' }]}
      />

      <LoadNotice queries={[['os departamentos', departmentsQuery]]} />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : docsQuery.isLoadingError ? (
        <LoadError what="os documentos" query={docsQuery} />
      ) : docs.length === 0 ? (
        <Empty icon={<Inbox size={44} />} title="Nenhum documento">{search || filtering > 0 || situacao ? 'Nada com esses filtros.' : 'O que o escritório enviar aparece aqui.'}</Empty>
      ) : (
        <ul aria-label="Documentos" className="divide-y divide-border rounded-lg bg-surface px-4 py-1">
          {docs.map((d) => {
            const overdue = !!d.dueDate && isPastDateOnlyUTC(d.dueDate, new Date())
            const state = documentState(d, overdue)
            const st = STATE_UI[state]
            const about = [d.departmentName, d.competence && `competência ${formatCompetence(d.competence)}`, d.dueDate && `${overdue ? 'venceu' : 'vence'} ${formatDateOnlyUTC(d.dueDate)}`]
            return (
              <li key={d.id}>
                <Row
                  to={`/portal/documents/${d.id}`}
                  lead={<Leaf date={d.requiresPayment ? d.dueDate : null} tone={state === 'unpaid-overdue' ? 'danger' : state === 'paid' ? 'neutral' : 'info'} icon={<FileText size={22} />} />}
                  title={d.title}
                  detail={(
                    <>
                      {about.filter(Boolean).join(', ')}
                      {d.fileUpdatedAt && <span className="block">Documento atualizado em {new Date(d.fileUpdatedAt).toLocaleDateString('pt-BR')}</span>}
                    </>
                  )}
                  right={(
                    <span className="flex shrink-0 flex-col items-end gap-1.5 md:flex-row-reverse md:items-center md:gap-4">
                      <span className="md:w-36 md:text-right"><Tag tone={st.tone}>{st.label}</Tag></span>
                      {d.requiresPayment && d.amount && <span className="text-[15px] font-bold text-foreground">{formatBRL(d.amount)}</span>}
                    </span>
                  )}
                />
              </li>
            )
          })}
        </ul>
      )}
    </PortalPage>
  )
}
