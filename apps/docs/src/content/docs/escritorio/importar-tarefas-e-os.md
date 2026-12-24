---
title: Importar tarefas recorrentes e modelos de OS por planilha
description: Cadastrar de uma vez as tarefas recorrentes e os modelos de OS do escritório — baixar o modelo, preencher as quatro abas, conferir a prévia com as próximas datas e importar.
sidebar:
  order: 7.6
---

Use **Importar planilha** para cadastrar de uma vez, na implantação, as obrigações do escritório e os serviços avulsos. A planilha cria as [tarefas recorrentes](/configuracoes/tarefas-recorrentes/) e os [modelos de OS](/configuracoes/modelos-de-os/). O botão fica em **Configurações › Tarefas recorrentes** e em **Configurações › Modelos de OS**, e só o **Administrador** importa. Cada linha vira um cadastro igual ao que você faria na tela, com os vencimentos por estado ou cidade e os documentos.

Nada é gravado antes de você conferir a **prévia**. Na confirmação, ou tudo é criado, ou nada é.

## Antes de começar
- Cadastre os **[departamentos](/configuracoes/departamentos/)**. Sem nenhum, **Baixar modelo** avisa e leva a Configurações › Departamentos.
- Se for usar o robô de documentos, confira se os **tipos do robô** que você precisa estão ativos. O modelo só traz para escolher os tipos ativos.
- Os **clientes não entram nesta planilha**. As tarefas recorrentes são criadas sem nenhum cliente vinculado. Os clientes você vincula depois, na tela de cada tarefa (veja [Depois de importar](#depois-de-importar)).

## Passo a passo
1. **Baixar modelo**: a planilha é gerada para o seu escritório, com listas para escolher o departamento, a periodicidade, os tipos do robô e os demais valores. Use sempre o modelo mais recente: um modelo de outro escritório é recusado. Planilha baixada antes da regra única de geração ainda é aceita: o dia de criar a tarefa é ignorado, com um aviso.
2. **Preencha as abas** (detalhes abaixo). A aba **Instruções** resume o que pôr em cada coluna.
3. **Enviar planilha** (.xlsx, até 5 MB). A prévia mostra os totais (**Tarefas a criar**, **OS a criar**, **Puladas (já existem)**, **Com erro**) e um quadro por aba com as linhas e o que vai acontecer com cada uma.
4. Confira as **próximas datas**. Embaixo de cada tarefa recorrente aparece quando a próxima tarefa vence, a meta interna (quando cai num dia diferente do vencimento), a competência e o dia em que ela será criada. Por exemplo: "SP: vence 15/01/2027 · meta 13/01/2027 · competência 12/2026 · criada em 20/12/2026". Quando há vencimento local, aparece uma linha por local e uma para os **demais locais**. A conta é a mesma da geração automática, com fins de semana e feriados.
5. **Importar N tarefas e N OS**: cria tudo de uma vez. Em seguida a tela lista o que foi criado, com um link para cada cadastro.

A prévia vale **7 dias**. Depois disso, envie a planilha de novo.

## As abas
Colunas com `*` são obrigatórias. Uma coluna com um valor entre parênteses, como "Prioridade (Média)", pode ficar em branco: vale o valor entre parênteses, o mesmo que a tela de cadastro sugere. Se você apagar uma dessas colunas, a prévia avisa e o valor entre parênteses vale para todas as linhas. Uma coluna que não faz parte do modelo (renomeada ou acrescentada) é ignorada, também com aviso: confira se não era uma coluna do modelo com o nome trocado.

### Recorrentes
Uma tarefa recorrente por linha.

- **Nome**, **Departamento**, **Periodicidade** (Semanal, Mensal, Trimestral ou Anual) e **Dia do vencimento**. Para as periodicidades mensal, trimestral e anual, o dia vai de 1 a 31. Para a semanal, use o dia da semana: Segunda a Domingo.
- **Nos meses**: na trimestral, o grupo de meses (por exemplo, "Jan, Abr, Jul, Out"); na anual, o mês. Na mensal e na semanal, fica em branco.
- **Se cair no fim de semana** (Manter, Antecipar ou Adiar), **Refere-se a** (a competência: Mesmo mês, Mês anterior, 2 ou 3 meses antes), **Gerar com mais antecedência** (Não, ou de 1 a 6 meses a mais que a [regra do escritório](/configuracoes/tarefas-recorrentes/#quando-as-tarefas-são-geradas)).
- **Meta interna em dias** e o que fazer se a meta cair no fim de semana; **Prioridade**; **Instruções para a equipe**.
- **Cliente vê**, **Concluir automaticamente**, **Avisar por WhatsApp** e **Avisar por e-mail**: Sim ou Não.
- **Só para os locais listados**: Sim cria a tarefa apenas para os clientes dos estados ou cidades da aba Vencimento local; os demais locais ficam sem a tarefa.

### OS
Um modelo de OS por linha: **Nome**, **Departamento**, prioridade, prazo em dias úteis e as opções de Sim ou Não da tela de cadastro. Marque Sim em **Pode abrir avulsa** ou em **Usada em processos** (ao menos uma). Uma OS em que algum documento entregue usa o robô precisa de **Pede competência** = Sim.

### Vencimento local (opcional)
Dia de vencimento diferente por estado ou por cidade, uma linha por local. Em **Tarefa**, escreva o nome exatamente como na aba Recorrentes. Preencha a **UF** ou a **Cidade** (como "Campinas/SP"), o **Dia do vencimento** e o que fazer se cair no fim de semana. Para uma mesma tarefa, use só estados ou só cidades.

### Documentos (opcional)
Documentos de tarefas e de OS, na ordem em que devem aparecer. Em **Tarefa ou OS**, o nome exatamente como nas abas Recorrentes ou OS. Em **Tipo**: **Pedido ao cliente** (o cliente envia) ou **Entregue** (o escritório entrega). Para entregues, marque **É guia de pagamento** e escolha o **Tipo do robô** quando o robô deve conferir o documento.

## Nomes que já existem
O nome identifica a linha nas abas Vencimento local e Documentos, por isso não pode repetir entre Recorrentes e OS. Se o escritório já tem uma tarefa recorrente ou um modelo de OS com o mesmo nome, ativo ou não, a linha é **pulada**: o cadastro que existe **nunca é alterado**. As linhas de vencimento local e de documentos dessa tarefa ou OS também ficam de fora.

Por isso, mandar a mesma planilha de novo não duplica nada. As linhas já importadas aparecem como **Pulada (já existe)**, e só entra o que for novo.

## Erros
Cada problema da prévia diz a aba, a linha e a coluna. Por exemplo: "Recorrentes · linha 3 · Cliente vê (Sim): Use Sim ou Não.". Com qualquer erro, o botão de importar fica desligado: corrija a planilha e envie de novo. Os **avisos** não impedem a importação.

Erros comuns:
- **Cidade não encontrada em SP**: a cidade é conferida com a tabela do IBGE. Escreva o nome como na lista oficial.
- **Tipo do robô não encontrado**: o tipo foi desativado ou o nome foi digitado. Escolha na lista do modelo. Maiúsculas, acentos e o tipo de traço entre o código e o nome ("DAS - Simples" ou "DAS – Simples") não importam.
- **OS com robô precisa pedir competência**: marque Sim em "Pede competência" nessa OS.
- **Digite o valor (fórmulas não são aceitas)**: escreva o valor na célula, sem "=".

Se algo mudou no escritório entre a prévia e a confirmação (um departamento foi excluído, um tipo do robô foi desativado ou alguém cadastrou um dos nomes pela tela), nada é criado. A prévia é refeita com a situação atual e a tela avisa. Confira de novo e importe.

## Depois de importar
- As tarefas recorrentes ficam **ativas e sem clientes**. Abra cada uma pelo link da lista, ou em Configurações › Tarefas recorrentes › **Vínculos e geração**, para vincular os clientes e gerar as tarefas.
- Os modelos de OS já podem ser usados para abrir OS e em processos.
- Nada é avisado ao cliente na importação.

## Histórico
**Importações anteriores** lista cada envio com a data, quem enviou, a situação (Prévia, Importada ou Expirada) e quantas tarefas e OS a planilha trazia. Clique no arquivo para abrir a importação: uma importada mostra o que foi criado.
