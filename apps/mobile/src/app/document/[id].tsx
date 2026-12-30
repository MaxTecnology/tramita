import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, errorText } from '@/lib/api'
import { EVENTS, situationOf } from '@/lib/documents'
import { competenceOf, dateAndTime, formatBRL, fullDay, shortDate, toApiAmount } from '@/lib/format'
import { useDocument, useFile, type PortalDocumentDetail } from '@/lib/queries'
import { dropProof, usePayment } from '@/lib/payment'
import { useSession } from '@/lib/session'
import { BackButton, Button, Card, Field, Notice, Row, Tag, Title, TONES, Txt } from '@/ui/kit'
import { PickFile } from '@/ui/PickFile'
import { ClosedNotice, OfCompany, useReadOnly } from '@/ui/ReadOnly'
import { useColors } from '@/ui/theme'
import { usePull } from '@/ui/usePull'

export default function Document() {
  const { activeId } = useSession()
  const { id } = useLocalSearchParams<{ id: string }>()
  return activeId ? <DocumentOf key={`${activeId}-${id}`} accountId={activeId} id={id} /> : null
}

function DocumentOf({ accountId, id }: { accountId: string; id: string }) {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const query = useDocument(accountId, id)
  const pull = usePull(query.refetch)
  // Cancelled by the office: what was on screen no longer counts
  const gone = query.error instanceof ApiError && query.error.status === 404
  const doc = gone ? undefined : query.data
  useEffect(() => { if (gone) dropProof(accountId, id) }, [gone, accountId, id])

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        testID="document"
        contentContainerStyle={{ padding: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 16 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl {...pull} />}
      >
        <BackButton onPress={() => (router.canGoBack() ? router.back() : router.replace('/documents'))} />
        {gone && <Txt tone="muted">Este documento não está mais disponível.</Txt>}
        {query.isError && !gone && <><Notice>{errorText(query.error)}</Notice><Button label="Tentar de novo" onPress={() => void query.refetch()} /></>}
        {query.isPending && <ActivityIndicator accessibilityLabel="Carregando" color={colors.accent} />}
        {doc && <OfCompany accountId={accountId} clientId={doc.clientId}><Details accountId={accountId} doc={doc} /></OfCompany>}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

function Details({ accountId, doc }: { accountId: string; doc: PortalDocumentDetail }) {
  const router = useRouter()
  const readOnly = useReadOnly()
  const { label, tone, late } = situationOf(doc)
  const toPay = doc.requiresPayment && !doc.paidAt && !readOnly
  const payment = usePayment(accountId, doc, toPay)
  const file = useFile(accountId, doc.id, (url) => Linking.openURL(url))
  const undo = () => Alert.alert('Desfazer o pagamento desta guia?', 'A guia volta para "a pagar".', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Desfazer', style: 'destructive', onPress: payment.undo },
  ])
  const talk = toPay ? doc.conversationTaskId : null
  const askForAnother = (taskId: string) => router.push({
    pathname: '/conversation/[id]',
    params: {
      id: taskId, kind: 'task', clientId: doc.clientId,
      draft: late && doc.dueDate ? `A guia "${doc.title}" venceu em ${fullDay(doc.dueDate)}. Pode enviar uma atualizada?` : `Pode enviar a guia "${doc.title}" atualizada?`,
    },
  })
  const facts = [
    ['Vencimento', doc.dueDate && fullDay(doc.dueDate)],
    ['Competência', doc.competence && competenceOf(doc.competence)],
    ['Arquivo', doc.attachment?.filename],
    ['Comprovante', doc.paymentProof?.filename],
    ['Atualizado pelo escritório', doc.fileUpdatedAt && shortDate(doc.fileUpdatedAt)],
    ['Recado do escritório', doc.content],
  ].filter((fact): fact is [string, string] => !!fact[1])

  return (
    <>
      <View style={{ gap: 6 }}>
        <Title>{doc.title}</Title>
        <Txt size={15} tone="muted">{doc.departmentName}, protocolo {doc.number}</Txt>
        {!doc.requiresPayment && <View style={{ alignSelf: 'flex-start' }}><Tag tone={tone}>{label}</Tag></View>}
      </View>
      <ClosedNotice accountId={accountId} clientId={doc.clientId} />
      {doc.requiresPayment && <Amount doc={doc} />}
      {doc.attachment && <Button label="Abrir o arquivo" busy={file.isPending} onPress={() => file.mutate()} />}
      {file.isError && <Notice>{file.error instanceof ApiError ? file.error.message : 'Não foi possível abrir o arquivo. Tente de novo.'}</Notice>}
      {talk && <Button kind="plain" label="Pedir guia atualizada" onPress={() => askForAnother(talk)} />}
      {toPay && <PayForm key={doc.amount} payment={payment} />}
      {doc.paidAt && !readOnly && (
        <>
          {payment.undoError && <Notice>{errorText(payment.undoError)}</Notice>}
          <Button kind="plain" label="Desfazer pagamento" busy={payment.undoing} onPress={undo} />
        </>
      )}
      {facts.length > 0 && <Card title="Sobre o documento">{facts.map(([name, value], i) => <Row key={name} title={value} detail={name} label={`${name}, ${value}`} last={i === facts.length - 1} />)}</Card>}
      <Card title="Histórico">
        {doc.events.map((e, i) => (
          <Row
            key={`${e.type}-${e.createdAt}-${i}`}
            title={EVENTS[e.type] ?? 'Atualizado'}
            detail={[e.actorName, dateAndTime(e.createdAt), e.detail].filter(Boolean).join(', ')}
            last={i === doc.events.length - 1}
          />
        ))}
      </Card>
    </>
  )
}

function Amount({ doc }: { doc: PortalDocumentDetail }) {
  const colors = useColors()
  const readOnly = useReadOnly()
  const { late } = situationOf(doc)
  const { bg, text } = TONES[doc.paidAt ? 'success' : late ? 'danger' : 'info']
  const value = (doc.paidAt && doc.paidAmount) || doc.amount
  const due = doc.dueDate && fullDay(doc.dueDate)
  const when = doc.paidAt ? `Paga em ${shortDate(doc.paidAt)}` : !due ? 'A pagar' : late ? `Venceu em ${due}` : `Vence em ${due}`
  return (
    <View style={{ backgroundColor: colors[bg], borderRadius: 18, padding: 20, gap: 4 }}>
      <Txt size={15} weight={700} tone={text}>{when}</Txt>
      {value && <Txt size={34} weight={800} tone={text} adjustsFontSizeToFit numberOfLines={1}>{formatBRL(value)}</Txt>}
      {doc.paidAt && <Txt size={14} tone={text}>{doc.paidBy ? `Marcada por ${doc.paidBy.name}` : 'Marcada como paga'}{doc.paymentProof ? ', com comprovante.' : '.'}</Txt>}
      {!doc.paidAt && late && !readOnly && <Txt size={14} tone={text}>O valor pode ter mudado. Peça ao escritório uma guia atualizada antes de pagar.</Txt>}
    </View>
  )
}

function PayForm({ payment }: { payment: ReturnType<typeof usePayment> }) {
  const colors = useColors()
  const { typed, proof } = payment
  const [invalid, setInvalid] = useState(false)
  const [picking, setPicking] = useState(false)
  const pay = () => {
    const value = toApiAmount(typed)
    setInvalid(value === null)
    if (value !== null) payment.pay(value)
  }
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 12 }}>
      <Txt size={18} weight={700} accessibilityRole="header">Já pagou?</Txt>
      <Txt size={15} tone="muted">Marque para o seu controle. O escritório também vê.</Txt>
      <Field label="Valor pago" value={typed} onChangeText={(text) => { payment.type(text); setInvalid(false) }} keyboardType="decimal-pad" />
      {invalid && <Notice>Valor inválido. Use o formato 1.234,56.</Notice>}
      {proof ? (
        <View>
          <Txt size={14} weight={600}>Comprovante</Txt>
          <Txt size={15} tone="muted">{proof.name}</Txt>
          {!payment.sending && <Button kind="plain" align="start" label="Tirar o comprovante" onPress={payment.takeOff} />}
        </View>
      ) : <PickFile kind="outline" label="Anexar comprovante" onPicked={payment.choose} onPicking={setPicking} />}
      {payment.error && <Notice>{errorText(payment.error)}</Notice>}
      <Button label="Marcar como paga" busy={payment.sending || picking} onPress={pay} />
    </View>
  )
}
