---
title: Leitura de documentos (robô)
description: O robô que lê PDFs de guias e declarações — fila de conferência, entrega na tarefa certa, conferência na entrega e modelos de documento.
sidebar:
  order: 6
---

O robô lê cada PDF de guia ou declaração — CNPJ/CPF, competência, valor e vencimento —, encontra o cliente e a tarefa daquele mês e sugere a entrega. Você confirma antes de chegar ao cliente.

## A fila de leitura
**Leitura de documentos** (menu à esquerda) recebe os PDFs: envie vários de uma vez, ou eles chegam pelas entregas das tarefas. Depois que o robô lê, cada documento aparece com:

- o cliente e a tarefa encontrados (*"Competência 10/2026 — tarefa DAS"*), ou **Sem tarefa aberta** / **Sem entrega sugerida**;
- **Valor e vencimento** lidos, e **Ver campos lidos** com tudo o que o robô extraiu;
- avisos como **Possível duplicata de outro documento já enviado** ou **O robô não reconheceu este documento**.

Se o robô errou a tarefa, **Trocar tarefa** (escolha o cliente e a tarefa). Confirmado, o documento é **entregue ao cliente** na tarefa. **Confirmar N sem pendência** entrega de uma vez todos os que o robô casou sem dúvida, e **Concluir N tarefas prontas** encerra as tarefas que ficaram com tudo entregue.

Documentos recusados ficam numa aba própria e podem ser reabertos (voltam para a fila).

## Conferência na entrega
Quando o [modelo de OS](/configuracoes/modelos-de-os/) ou a tarefa recorrente marca uma entrega com 🤖, o robô confere o arquivo na hora de entregar:

- **bloqueia** um documento de outro cliente: *"Este documento é de BETA — não pode ser entregue a ACME"*;
- **avisa** quando a competência não bate: *"Competência do documento: 09/2026 — a tarefa é de 08/2026"* — dá para **Entregar mesmo assim**;
- se não conseguir ler o arquivo, avisa e deixa você decidir.

## Modelos de documento
**Configurações › Modelos de documento** guarda os layouts que o robô reconhece. Os **padrões do sistema** (mantidos pela AutoHubs) já vêm prontos para as guias e declarações mais comuns.

Para um documento que o robô ainda não conhece (ex.: Recibo de Pagamento RH):

1. **Novo modelo** e **Escolher PDF de amostra**.
2. **Marcar âncoras** — clique em textos fixos que identificam esse layout (o título, um rótulo).
3. Marque os campos: clique no campo (competência, valor, vencimento, ou **+ Campo customizado** — texto livre, valor em dinheiro, período trimestral) e depois no valor dele na amostra.
4. **Salvar modelo**.

Se a amostra também bater com outro modelo, o Tramita avisa: salvar pode fazer o robô parar de reconhecer automaticamente documentos do outro. **Arquivar** um modelo faz o robô deixar de usar aquele layout.
