import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { situationOf } from '@/lib/documents'
import { competenceOf, formatBRL, fullDay, shortDate } from '@/lib/format'
import { useCompany, useDepartments, useDocuments, type DocumentFilters, type PortalDocument } from '@/lib/queries'
import { useSession } from '@/lib/session'
import { Button, Chip, Field, IconBox, Notice, Row, Tag, Title, TONES, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { useColors } from '@/ui/theme'

const TYPING_MS = 400
const SITUATIONS = [{ label: 'Todos' }, { label: 'A pagar', value: 'unpaid' }, { label: 'Pagos', value: 'paid' }] as const

export default function Documents() {
  const { activeId } = useSession()
  return activeId ? <DocumentsOf key={activeId} accountId={activeId} /> : null
}

function DocumentsOf({ accountId }: { accountId: string }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { query, company, companies } = useCompany(accountId)
  if (company) return <DocumentsList key={company.id} refreshCompanies={query.refetch} accountId={accountId} clientId={company.id} company={companies.length > 1 ? company.name : undefined} />
  return (
    <View style={{ flex: 1, backgroundColor: colors.background, padding: 20, paddingTop: insets.top + 20, gap: 16 }}>
      <Title>Documentos</Title>
      {query.isError && <><Notice>{errorText(query.error)}</Notice><Button label="Tentar de novo" onPress={() => void query.refetch()} /></>}
      {query.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
      {query.data && <Txt tone="muted">Nenhuma empresa ligada ao seu acesso. Fale com a sua contabilidade.</Txt>}
    </View>
  )
}

// "2026-12", some months away
function monthFrom(month: string | undefined, step: number): string {
  const now = new Date()
  const [year = 0, number = 1] = month?.split('-').map(Number) ?? [now.getFullYear(), now.getMonth() + 1]
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7)
}

function DocumentsList({ accountId, clientId, company, refreshCompanies }: { accountId: string; clientId: string; company: string | undefined; refreshCompanies: () => Promise<unknown> }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [filters, setFilters] = useState<DocumentFilters>({})
  const [typed, setTyped] = useState('')
  const [open, setOpen] = useState(false)
  const departments = useDepartments(accountId, clientId)
  const documents = useDocuments(accountId, clientId, filters)

  // A filter that is not in use leaves the request
  const change = (next: DocumentFilters) => setFilters((now) => Object.fromEntries(Object.entries({ ...now, ...next }).filter(([, value]) => value)))
  useEffect(() => {
    const timer = setTimeout(() => change({ search: typed.trim() }), TYPING_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const inUse = [filters.competence, filters.departmentId].filter(Boolean).length
  const { competence } = filters
  const refresh = () => void Promise.all([refreshCompanies(), documents.refetch(), departments.refetch()])

  return (
    <FlatList
      testID="documents"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 20, paddingTop: insets.top + 20 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={documents.isRefetching && !documents.isPlaceholderData} onRefresh={refresh} tintColor={colors.accent} progressViewOffset={insets.top} />}
      data={documents.data ?? []}
      keyExtractor={(d) => d.id}
      renderItem={({ item, index }) => (
        <DocumentRow document={item} first={index === 0} last={index === (documents.data?.length ?? 0) - 1} onPress={() => router.push({ pathname: '/document/[id]', params: { id: item.id } })} />
      )}
      ListHeaderComponent={(
        <View style={{ gap: 14, paddingBottom: 16 }}>
          <View>
            <Title>Documentos</Title>
            <Txt size={15} tone="muted">{company ?? 'Guias e arquivos que o escritório enviou'}</Txt>
          </View>
          <Field label="Buscar" placeholder="Nome do documento" value={typed} onChangeText={setTyped} returnKeyType="search" autoCorrect={false} clearButtonMode="while-editing" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {SITUATIONS.map((s) => {
              const value = 'value' in s ? s.value : undefined
              return <Chip key={s.label} label={s.label} selected={filters.paymentStatus === value} onPress={() => change({ paymentStatus: value })} />
            })}
            <Chip label={inUse > 0 ? `Filtros, ${inUse}` : 'Filtros'} selected={open} onPress={() => setOpen(!open)} />
          </View>
          {open && (
            <View style={{ gap: 8 }}>
              <Txt size={14} weight={600}>Competência</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                {competence ? (
                  <>
                    <Chip label="Mês anterior" icon="back" onPress={() => change({ competence: monthFrom(competence, -1) })} />
                    <Txt weight={700} accessibilityLiveRegion="polite">{competenceOf(`${competence}-01`)}</Txt>
                    <Chip label="Próximo mês" icon="chevron" onPress={() => change({ competence: monthFrom(competence, 1) })} />
                    <Chip label="Todos os meses" onPress={() => change({ competence: undefined })} />
                  </>
                ) : <Chip label="Escolher o mês" onPress={() => change({ competence: monthFrom(undefined, 0) })} />}
              </View>
              {departments.isError && <Notice tone="warning">Não foi possível carregar os departamentos.</Notice>}
              {(departments.data?.length ?? 0) > 1 && (
                <>
                  <Txt size={14} weight={600}>Departamento</Txt>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Chip label="Todos os departamentos" selected={!filters.departmentId} onPress={() => change({ departmentId: undefined })} />
                    {departments.data?.map((d) => <Chip key={d.id} label={d.name} selected={filters.departmentId === d.id} onPress={() => change({ departmentId: d.id })} />)}
                  </View>
                </>
              )}
            </View>
          )}
          {documents.isError && <><Notice>{errorText(documents.error)}</Notice><Button label="Tentar de novo" onPress={refresh} /></>}
          {(documents.isPending || documents.isPlaceholderData) && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
        </View>
      )}
      ListEmptyComponent={documents.data && !documents.isPlaceholderData && !documents.isError ? (
        <Txt tone="muted">{Object.keys(filters).length > 0 ? 'Nada com esses filtros.' : 'O que o escritório enviar aparece aqui.'}</Txt>
      ) : undefined}
    />
  )
}

function DocumentRow({ document: d, first, last, onPress }: { document: PortalDocument; first: boolean; last: boolean; onPress: () => void }) {
  const colors = useColors()
  const { label, tone, late } = situationOf(d)
  const amount = d.requiresPayment && d.amount ? formatBRL((d.paidAt && d.paidAmount) || d.amount) : undefined
  const about = [
    d.departmentName,
    d.competence && `competência ${competenceOf(d.competence)}`,
    d.dueDate && `${late ? 'venceu' : 'vence'} ${fullDay(d.dueDate)}`,
    d.fileUpdatedAt && `atualizado em ${shortDate(d.fileUpdatedAt)}`,
  ]
  const round = 18
  return (
    <View style={{ backgroundColor: colors.surface, paddingHorizontal: 16, borderTopLeftRadius: first ? round : 0, borderTopRightRadius: first ? round : 0, borderBottomLeftRadius: last ? round : 0, borderBottomRightRadius: last ? round : 0 }}>
      <Row
        lead={<IconBox name="doc" bg={TONES[tone].bg} color={TONES[tone].text} />}
        title={d.title}
        detail={about.filter(Boolean).join(', ')}
        says={[label, amount].filter(Boolean).join(', ')}
        below={<View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 6 }}><Tag tone={tone}>{label}</Tag>{amount && <Txt size={15} weight={700}>{amount}</Txt>}</View>}
        right={<Icon name="chevron" size={18} color={colors.muted} />}
        last={last}
        onPress={onPress}
      />
    </View>
  )
}
