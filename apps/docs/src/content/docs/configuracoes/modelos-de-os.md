---
title: Modelos de OS
description: Cada serviço avulso do escritório — onde é usado, documentos a cobrar e a entregar, prazo interno, competência, visibilidade ao cliente e conferência pelo robô.
sidebar:
  order: 5
---

**Configurações › Modelos de OS** (Admin) define cada tipo de [ordem de serviço](/escritorio/ordens-de-servico/): recálculo de DAS, certidão negativa, alteração cadastral… Crie um modelo para cada serviço que o escritório presta.

## Campos do modelo

### Identificação
- **Nome** (ex.: Recálculo de DAS), **Descrição**, **Departamento** e **Prioridade**.
- **Prazo interno (dias úteis)** — de 1 a 365. Vazio = sem prazo.

### Onde é usada
Marque um ou os dois:
- **Avulsa** — o escritório abre pela tela de OS e o cliente pode solicitar. Aparece em **Nova OS** e na lista de serviços do portal.
- **Dentro de processos** — pode ser etapa de um [modelo de processo](/configuracoes/modelos-de-processo/) (ex.: Abertura de empresa).

### Comportamento
- **Pede competência** — a OS é de um período (ex.: recálculo de 03/2025). Obrigatório quando o robô confere a entrega: ele casa o documento pelo mês.
- **Visível ao cliente** — o cliente acompanha a OS e recebe os documentos no portal.
- **Concluir sozinha quando tudo for entregue** — encerra quando os documentos do cliente estão resolvidos e todas as entregas foram feitas.
- **Ativo** — inativo não aparece para abrir novas OS.

### Documentos
- **Documentos a cobrar do cliente** (ex.: Extrato bancário) — viram pedidos no portal: em [Enviar documentos](/portal/enviar-documentos/), na OS avulsa, ou dentro do processo.
- **Documentos a entregar ao cliente** (ex.: Guia recalculada) — o que o escritório entrega. Marque **guia** quando é uma guia de pagamento. O 🤖 numa entrega indica o [modelo de documento](/escritorio/leitura-de-documentos/) que o robô reconhece para conferi-la.

## A lista
Mostra onde cada modelo é usado (**Avulsa**, **Só em processos**, **Avulsa e em processos**), o prazo interno e **Robô confere a entrega**. **Excluir** um modelo já usado o desativa em vez de apagar — o histórico continua.

Para cadastrar muitos de uma vez, use a [importação por planilha](/escritorio/importar-tarefas-e-os/).
