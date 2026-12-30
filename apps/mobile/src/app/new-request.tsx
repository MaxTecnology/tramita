import { useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { useIsFocused, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { errorText } from '@/lib/api'
import { competenceOf, monthFrom } from '@/lib/format'
import { useCompany, useDepartments } from '@/lib/queries'
import { addFile, filesOfNew, useNewRequest, useServices } from '@/lib/requests'
import { useSession } from '@/lib/session'
import { dropUpload, useUploads } from '@/lib/uploads'
import { BackButton, Button, Card, Chip, Field, Notice, Row, Title, Txt } from '@/ui/kit'
import { Icon } from '@/ui/Icon'
import { PickFile } from '@/ui/PickFile'
import { ClosedNotice } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'

const MAX_FILES = 5

export default function NewRequest() {
  const { activeId, accounts } = useSession()
  const { company } = useCompany(activeId ?? '')
  const orgName = accounts.find((a) => a.id === activeId)?.orgName ?? ''
  if (activeId && company?.closed) return <Closed accountId={activeId} clientId={company.id} />
  return activeId && company ? <Form key={`${activeId}-${company.id}`} accountId={activeId} clientId={company.id} about={`Para ${orgName}, por ${company.name}`} /> : null
}

function Closed({ accountId, clientId }: { accountId: string; clientId: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flex: 1, backgroundColor: colors.background, padding: 20, paddingTop: insets.top + 8, gap: 16 }}>
      <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/requests'))} />
      <ClosedNotice accountId={accountId} clientId={clientId} />
    </View>
  )
}

function Form({ accountId, clientId, about }: { accountId: string; clientId: string; about: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const services = useServices(accountId, clientId)
  const departments = useDepartments(accountId, clientId)
  const { form, change, creating, arrived, discard } = useNewRequest(accountId, clientId)
  const prefix = filesOfNew(accountId, clientId)
  const files = useUploads(prefix, useIsFocused())
  const [checked, setChecked] = useState(false)
  const [picking, setPicking] = useState(false)

  const catalog = services.data ?? []
  const service = catalog.find((s) => `${s.kind}:${s.id}` === form.service)
  // With only one it is already chosen; one the person no longer reaches is dropped
  const offered = departments.data ?? []
  const departmentId = offered.length === 1 ? offered[0]?.id : offered.find((d) => d.id === form.departmentId)?.id
  const title = form.title.trim()
  const description = form.description.trim()
  const missing = [!title && 'Escreva o título.', !service && !departmentId && 'Escolha o departamento.'].filter((m) => typeof m === 'string')

  // The name of the service becomes the title when none was typed
  const choose = (id: string, name?: string) =>
    change({ service: id, ...(name && (!title || catalog.some((s) => s.name === form.title)) && { title: name }) })
  const send = (as = form) => {
    setChecked(true)
    if (missing.length > 0) return
    const body = {
      title,
      ...(description && { description }),
      ...(service ? { [service.kind === 'OS' ? 'osModelId' : 'processTemplateId']: service.id, ...(service.requiresCompetence && { competence: form.competence }) } : { departmentId }),
    }
    creating.send({ body, form: as }, { onSuccess: (id) => router.dismissTo({ pathname: '/requests', params: { request: id } }) })
  }

  const discardAll = () => { discard(); router.dismissTo('/requests') }
  const askToDiscard = () => Alert.alert('Descartar os arquivos?', 'Eles saem daqui sem ter sido enviados. Fotos tiradas agora não ficam na galeria.', [
    { text: 'Voltar', style: 'cancel' },
    { text: 'Descartar', style: 'destructive', onPress: discardAll },
  ])

  const mark = (selected: boolean) => selected && <Icon name="ok" size={20} color={colors.accent} />
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView testID="new-request" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 16 }}>
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/requests'))} />
        <View>
          <Title>Nova solicitação</Title>
          <Txt size={15} tone="muted">{about}</Txt>
        </View>
        {(services.error ?? departments.error) && (
          <>
            <Notice tone="warning">Não foi possível carregar os serviços e os departamentos.</Notice>
            <Button label="Tentar de novo" onPress={() => void Promise.all([services.refetch(), departments.refetch()])} />
          </>
        )}
        {catalog.length > 0 && (
          <Card title="Serviço">
            {catalog.map((s) => {
              const id = `${s.kind}:${s.id}`
              return <Row key={id} title={s.name} detail={s.description ?? undefined} selected={form.service === id} right={mark(form.service === id)} last={false} onPress={() => choose(id, s.name)} />
            })}
            <Row title="Outro" detail="Descrever o pedido" selected={!service} right={mark(!service)} last onPress={() => choose('')} />
          </Card>
        )}
        {service?.requiresCompetence && (
          <View style={{ gap: 8 }}>
            <Txt size={14} weight={600}>Mês do serviço</Txt>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Chip label="Mês anterior" icon="back" onPress={() => change({ competence: monthFrom(form.competence, -1) })} />
              <Txt weight={700} accessibilityLiveRegion="polite">{competenceOf(`${form.competence}-01`)}</Txt>
              <Chip label="Próximo mês" icon="chevron" onPress={() => change({ competence: monthFrom(form.competence, 1) })} />
            </View>
          </View>
        )}
        {!service && offered.length > 0 && (
          <View style={{ gap: 8 }}>
            <Txt size={14} weight={600}>Departamento</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {offered.map((d) => <Chip key={d.id} label={d.name} selected={departmentId === d.id} onPress={() => change({ departmentId: d.id })} />)}
            </View>
          </View>
        )}
        <Field label="Título" value={form.title} onChangeText={(text) => change({ title: text })} editable={!creating.sending} maxLength={200} placeholder="Ex.: Preciso de uma certidão atualizada" />
        <Field label="Descrição" value={form.description} onChangeText={(text) => change({ description: text })} editable={!creating.sending} multiline maxLength={4000} placeholder="Detalhe o que você precisa" />
        <View style={{ gap: 8 }}>
          <Txt size={14} weight={600}>Arquivos (opcional)</Txt>
          {files.map(([key, { file }]) => file && (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Txt size={15} style={{ flex: 1 }}>{file.name}</Txt>
              {!creating.sending && <Button kind="plain" label="Tirar" name={`Tirar ${file.name}`} onPress={() => dropUpload(key)} />}
            </View>
          ))}
          {files.length < MAX_FILES
            ? <PickFile kind="outline" label="Anexar arquivo" busy={creating.sending} onPicked={(file) => addFile(prefix, accountId, file)} onPicking={setPicking} />
            : <Txt size={14} tone="muted">Até {MAX_FILES} arquivos aqui. Depois de enviar, você pode anexar mais.</Txt>}
        </View>
        {checked && missing.map((m) => <Notice key={m}>{m}</Notice>)}
        {creating.error && <Notice>{errorText(creating.error)}</Notice>}
        {arrived ? (
          <>
            {files.length > 0 && <Notice tone="warning">Os arquivos escolhidos aqui não foram junto. Você pode anexá-los na solicitação que chegou.</Notice>}
            <Button label="Descartar e ver solicitações" onPress={files.length > 0 ? askToDiscard : discardAll} />
            <Button kind="outline" label="Enviar como um pedido novo" busy={picking} onPress={() => send({ ...form, key: undefined })} />
          </>
        ) : <Button label="Enviar solicitação" busy={creating.sending || picking} onPress={() => send()} />}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
