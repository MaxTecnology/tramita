import { View } from 'react-native'
import type { Picked } from '@/lib/files'
import { Button, Txt } from '@/ui/kit'

export function ChosenFile({ file, orgName, tried, sending, onSend, onGiveUp }: { file: Picked; orgName: string; tried: boolean; sending: boolean; onSend: () => void; onGiveUp: () => void }) {
  return (
    <>
      <View>
        <Txt size={14} weight={600}>Arquivo escolhido</Txt>
        <Txt size={15} tone="muted">{file.name}</Txt>
      </View>
      <Button label={tried && !sending ? 'Tentar de novo' : `Enviar para ${orgName}`} name={tried && !sending ? `Tentar de novo com ${file.name}` : undefined} busy={sending} onPress={onSend} />
      {!sending && <Button kind="plain" label="Desistir" name={`Desistir de ${file.name}`} onPress={onGiveUp} />}
    </>
  )
}
