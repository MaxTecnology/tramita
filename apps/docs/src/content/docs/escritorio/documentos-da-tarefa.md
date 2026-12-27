---
title: Documentos da tarefa
description: Cobrar documentos do cliente, conferir (aprovar ou rejeitar), entregar documentos ao cliente, pedir aprovação de um arquivo e fechar uma aprovação fora do portal.
sidebar:
  order: 4
---

Na [gaveta da tarefa](/escritorio/tarefas/#a-gaveta-da-tarefa), a seção de documentos tem dois lados: o que o escritório **cobra do cliente** e o que o escritório **entrega ao cliente**.

## A cobrar do cliente
Os pedidos vêm do [modelo de OS](/configuracoes/modelos-de-os/), da [tarefa recorrente](/configuracoes/tarefas-recorrentes/) ou da coluna do processo — ou são adicionados na hora em **Documento a cobrar do cliente** (nome e, se quiser, **por que o cliente precisa enviar**).

O cliente envia pelo portal, em [Enviar documentos](/portal/enviar-documentos/). Cada pedido mostra a situação:

| Situação | O que fazer |
|---|---|
| **Pendente** | Esperar o cliente. Enquanto há pedido pendente, a tarefa fica **Com Impedimento** e o prazo interno da OS para. |
| **Em conferência** | Abrir o arquivo e decidir. |
| **Aprovado** | Pronto. |
| **Recusado** | O cliente vê o **motivo da rejeição** e envia de novo. A tarefa volta a ficar **Com Impedimento** até lá. |
| **Nada a enviar** | O cliente disse que não há esse documento no mês. Conta como resolvido; dá para rejeitar se o documento for necessário. |

Ao marcar a tarefa como **Desconsiderado** ou **Concluído**, o cliente deixa de ser cobrado pelo que ainda estava pendente: a tarefa desconsiderada some de Enviar documentos e a concluída aparece como encerrada, sem pedir nada. Uma tarefa desconsiderada continua assim mesmo que um documento fique pendente — para reabrir, o Admin usa **Reconsiderar**.

**O cliente pode trocar ou remover o arquivo** enquanto ele está em conferência e ninguém começou a trabalhar nele. Começar = **aprovar** o documento, mudar a tarefa para **Iniciado** ou **assumir** a tarefa; a partir daí só o escritório mexe. Uma remoção volta o pedido para Pendente, aparece no **Histórico** ("removeu o arquivo …"), avisa o responsável no sino, e o arquivo continua nos anexos marcado **Removido pelo cliente**. Se o cliente trocar ou remover o arquivo enquanto você confere, **Aprovar**/**Rejeitar** avisa e pede para abrir o arquivo atual — ninguém aprova um arquivo que não viu.

**Rejeitar documento** pede o motivo (ex.: arquivo ilegível, falta a página 2). O escritório também pode enviar o arquivo em nome do cliente (**Enviar arquivo**), por exemplo quando ele mandou por e-mail.

## A entregar ao cliente
São as entregas do escritório: guia, declaração, recibo, holerite. Vêm do modelo (ou adicione na hora pelo nome, ex.: Guia DAS). Em cada entrega, **Enviar arquivo** publica o documento para o cliente em [Documentos](/portal/documentos-recebidos/).

- Marque **Exige pagamento** quando é uma guia: informe o **valor**; o vencimento acompanha. Ela passa a aparecer em [Guias não pagas](/escritorio/guias-e-protocolos/#guias-não-pagas) até o cliente marcar como paga.
- **Substituir arquivo** troca o documento já entregue — *"Documento substituído — o cliente foi avisado"*.
- **Cancelar envio** tira o documento da visão do cliente (pede o **motivo do cancelamento**).
- Uma guia já marcada como paga só muda se o cliente desfizer o pagamento.

Se o modelo tem conferência pelo robô, o arquivo é conferido antes de chegar ao cliente — veja [Conferência na entrega](/escritorio/leitura-de-documentos/#conferência-na-entrega).

Quando os documentos do cliente estão resolvidos e todas as entregas foram feitas, o Tramita conclui a tarefa sozinho (se o modelo pede) ou pergunta *"Tudo entregue. Concluir a tarefa agora?"*.

## Pedir aprovação do cliente
Para o "de acordo" do cliente (prévia da folha, minuta de contrato): **Pedir aprovação do cliente**, escolha o arquivo e escreva uma **mensagem (opcional)**. A tarefa mostra **Aguardando aprovação do cliente** e o cliente aprova ou **pede ajuste** pelo portal ([como o cliente vê](/portal/processos/#aprovar-um-arquivo)). Só existe em tarefa visível ao cliente.

Se a resposta veio por fora (WhatsApp, telefone), **Fechar sem o portal** registra **como foi resolvido** — *Cliente aprovou fora da plataforma* ou *Sem resposta do cliente* — com um texto (ex.: "aprovado por WhatsApp em 12/11 às 15h"). O texto e o comprovante são internos: o cliente vê o motivo escolhido, quem fechou, a data e quantos dias o pedido esperou.
