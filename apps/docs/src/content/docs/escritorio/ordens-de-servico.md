---
title: Ordens de serviço
description: Serviços avulsos — abrir uma OS, prazo interno em dias úteis, espera pelo cliente, dependência entre OS, motivo de atraso e a lista de OS.
sidebar:
  order: 2
---

Uma **ordem de serviço (OS)** é um serviço avulso: um recálculo de DAS, uma certidão negativa, um parcelamento. É uma tarefa só — como as [recorrentes](/configuracoes/tarefas-recorrentes/) —, mas aberta quando alguém pede. Cada tipo de OS vem de um [modelo de OS](/configuracoes/modelos-de-os/), que diz os documentos a cobrar e a entregar, o prazo interno e se o robô confere a entrega.

Uma OS também pode ser **etapa de um processo** (por exemplo, "Viabilidade" dentro de "Abertura de empresa") — veja [Processos](/escritorio/processos/).

## Abrir uma OS
Três caminhos:

- **Ordens de Serviço › Nova OS** — escolha o **Modelo de OS**, o **Cliente** e, se o modelo pede, a **Competência** (o mês a que a OS se refere). **Abrir OS**.
- Aprovar uma **solicitação de serviço** do cliente feita pelo portal ([Solicitações](/escritorio/solicitacoes/)).
- Dentro de um processo, quando a etapa chega.

## A lista de OS
**Ordens de Serviço** mostra as OS avulsas e as de processos, com cliente, responsável e prazo. Filtros: busca por OS ou cliente, cliente, modelo e situação:

| Situação | Significa |
|---|---|
| **Atrasadas** | Passaram do prazo interno. |
| **Vencem logo** | Perto do fim do prazo interno. |
| **No prazo** | Ainda com folga. |
| **Aguardando cliente** | O relógio está parado: falta documento do cliente. |
| **Aguardando outra OS** | Só começa quando a OS de que depende terminar. |
| **Concluídas** | Encerradas. |

**Motivo do atraso pendente** marca a OS concluída fora do prazo que ainda não teve o motivo informado. Para resolver, abra a OS e clique em **Concluída com atraso — registrar o motivo**.

A OS abre na mesma gaveta das [tarefas](/escritorio/tarefas/#a-gaveta-da-tarefa), com os [documentos da tarefa](/escritorio/documentos-da-tarefa/).

## Prazo interno
O prazo interno é contado em **dias úteis** (sem fins de semana e [feriados](/configuracoes/feriados/)) a partir da liberação da OS, e **para** enquanto o escritório espera o cliente — documento pedido e não enviado, ou recusado. Por isso uma OS "atrasada" é atraso do escritório, não do cliente.

## Dependência
Num processo, uma OS pode depender de outra: fica **aguardando** até a anterior terminar e só então o prazo começa. O **Gerente** (ou o Admin) pode **Liberar agora** antes disso — o Tramita pergunta **Por que liberar antes?** e o motivo fica no histórico. Liberada, *"o prazo começou a contar"*.

## Concluir fora do prazo
Ao concluir uma OS que passou do prazo interno (já descontada a espera pelo cliente), o Tramita pede o **Motivo do atraso**, escolhido na lista de [motivos de atraso](/configuracoes/motivos-de-atraso/). O motivo fica no histórico e alimenta os relatórios.

## Conclusão automática
Se o modelo tem **Concluir sozinha quando tudo for entregue**, a OS se encerra quando os documentos do cliente estão resolvidos e todas as entregas foram feitas: *"Tudo entregue — tarefa concluída automaticamente"*. Sem essa opção, o Tramita pergunta *"Tudo entregue. Concluir a tarefa agora?"*.
