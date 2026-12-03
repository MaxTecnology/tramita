# Cliente troca ou remove documento enviado — design curto

**Aprovado por Max em 2026-12-03.** Produção com clientes: mudança aditiva, sem alterar dado existente.

## Por quê
O cliente anexa o arquivo errado e não consegue mais tirar: depois do envio a tela esconde as ações e o
arquivo aparece só como um link. O escritório precisa saber quando o cliente removeu algo, e precisa que,
uma vez em apuração, o cliente não mexa mais.

## Regra (abordagem C)
- Cliente pode **trocar** ou **remover** um arquivo enquanto o pedido está `UPLOADED` ("Enviado — em
  conferência") **e** a tarefa não está `STARTED`, `DONE` nem `DISREGARDED`.
- Trava quando o escritório **aprova** o documento, **ou** a tarefa vai para **Iniciado**, **ou** alguém **assume** a tarefa (histórico `assumed`, inclusive em lote) — o que vier primeiro. (Max, 2026-12-03: "assumir também trava". O responsável já definido não assume a própria tarefa; para ele a trava vem do Iniciado.)
  Mensagem: "O escritório já está conferindo. Para trocar o arquivo, fale na conversa."
- `PENDING` e `REJECTED` continuam aceitando envio mesmo com a tarefa Iniciado (para corrigir uma recusa).
- O escritório continua podendo trocar/recusar como hoje (sem trava do lado dele).

## Remover
- Confirmação. Pedido volta a `PENDING`, `attachmentId` = null; tarefa recalcula (volta a aguardar o cliente).
- Arquivo **não é apagado**: `Attachment.reviewStatus` = `REMOVED_BY_CLIENT` (valor novo do enum, migration aditiva).
- Histórico: ação `document_removed` (quem: o cliente; de: nome do pedido; para: nome do arquivo).
- Aviso no sino (in-app) para a equipe, igual ao de envio.

## Trocar
Mesmo endpoint de envio. Para o cliente, passa a respeitar a trava acima. O arquivo anterior fica `REPLACED`
(já existe).

## Visual (Enviar documentos e gaveta de tarefa de processo no portal)
- Pendente/Recusado: botão "Enviar arquivo" (primário pequeno) e "Nada a enviar" (secundário).
- Enviado: cartão do arquivo (ícone, nome, tamanho, data, "Abrir") + "Trocar arquivo" e "Remover",
  ou a mensagem de trava.

## Fora
Travar ações do próprio escritório; apagar arquivo do storage.
