---
title: Tarefas
description: A tela de trabalho da equipe — lista, Kanban e calendário, filtros, e tudo o que a gaveta da tarefa permite fazer.
sidebar:
  order: 1
---

**Tarefas** (menu à esquerda) reúne tudo o que a equipe tem para fazer: as obrigações geradas pelas [tarefas recorrentes](/configuracoes/tarefas-recorrentes/), as [ordens de serviço](/escritorio/ordens-de-servico/) e as tarefas dos [processos](/escritorio/processos/).

## Três jeitos de ver
No canto superior direito:

- **Lista** — uma linha por tarefa, com cliente, responsável, situação e prazo. A linha inteira abre a tarefa.
- **Kanban** — colunas por situação. Arrastar um cartão de uma coluna para outra muda a situação da tarefa.
- **Calendário** — o mês em grade, cada tarefa no dia da meta (ou do vencimento, se não houver meta). Quando um dia tem muitas, aparece **+N mais**.

## Filtros
Sempre à vista:

- **Minhas · Meu departamento · Todas** — de quem são as tarefas ([o que cada perfil vê](/comeco/perfis/#o-filtro-minhas--meu-departamento--todas)).
- **Busca** — por título, nome ou código do cliente.
- **Status** — começa em **Pendentes** (abertas, iniciadas e com impedimento: tudo o que ainda precisa de alguém). Também dá para ver **Todos** ou uma situação só. No Kanban esse filtro some, porque cada coluna já é uma situação.
- **Período** — **Este mês**, **Mês passado** ou **Personalizado** (de/até). "Este mês" mostra também as tarefas sem data e as **atrasadas de meses anteriores** que continuam abertas, para nada ficar esquecido.

No botão **Filtros**: **Cliente**, **Colaborador**, **Departamento** e **Tipo de tarefa** (uma tarefa recorrente específica, por exemplo só o DAS). O que estiver escolhido aparece como etiqueta embaixo da barra; clicar na etiqueta tira o filtro. **Limpar filtros** volta tudo ao padrão.

## Situações de uma tarefa

| Situação | Quando usar |
|---|---|
| **Aberto** | Ainda não começou. |
| **Iniciado** | Alguém está trabalhando nela. |
| **Com Impedimento** | Parada por algo de fora — em geral um documento que o cliente não enviou ou que foi recusado. |
| **Concluído** | Feita. |
| **Desconsiderado** | Não precisa ser feita neste período (por exemplo, o cliente não teve movimento). Não conta como atrasada. |

## Prazos: vencimento, meta e prazo interno
Uma tarefa pode ter três datas diferentes, e o Tramita mostra cada uma com seu nome:

- **Prazo** — o vencimento legal (o dia da guia).
- **Meta** — o dia em que o escritório quer ter terminado, antes do vencimento.
- **Prazo interno da OS** — nas ordens de serviço, contado em dias úteis a partir da liberação. Ele **para** enquanto o escritório espera o cliente.

Na lista e nos cartões, o prazo interno aparece em palavras:

| Etiqueta | Significa |
|---|---|
| faltam N dias úteis | No prazo. |
| vence hoje | Último dia útil. |
| atrasada há N dias úteis | Passou do prazo interno. |
| aguardando cliente há N dias | O relógio está parado: falta algo do cliente. |
| aguardando *nome da OS* | A OS só começa quando a outra terminar. |
| concluída | Encerrada. |

Uma data em vermelho na lista indica vencimento legal já passado.

## A gaveta da tarefa
Clique numa tarefa para abrir a gaveta à direita. **Esc** ou um clique fora fecha.

### Dados da tarefa
- **Título** — clique no título (ou no lápis ao lado) para renomear.
- **Status**, **Prioridade** (Baixa, Média, Alta, Urgente), **Departamento** e **Responsável**. A tarefa pode ser passada a qualquer pessoa da equipe, inclusive de outro departamento; ela continua no departamento dela.
- **Prazo** e **Meta**. Em tarefas recorrentes essas datas aparecem travadas com a nota *Definida pela tarefa recorrente*: para mudar, ajuste a recorrência e use **Atualizar pelo modelo**.
- **Competência** — o mês a que a obrigação se refere.
- **Cliente pode ver** — desmarcado, a tarefa é de controle interno: o cliente não a vê e não recebe aviso dela.
- **Descrição** — orientações, combinados, o que falta.

Em tarefas recorrentes em aberto, o Admin tem **Atualizar pelo modelo**: leva à tarefa a configuração atual da recorrência, com prévia do que muda. Tarefa com movimentação nunca é apagada. Veja [Atualizar tarefas já geradas](/configuracoes/tarefas-recorrentes/#atualizar-tarefas-já-geradas).

### Abas
- **Comentários** — conversa da tarefa. Marque **Interno (o cliente não vê)** para uma nota só da equipe. Se a tarefa nasceu de uma solicitação do cliente, a **Conversa da solicitação de origem** aparece abaixo, recolhida; responder ali fala na solicitação, não na tarefa.
- **Documentos** — o que o escritório **cobra do cliente** e o que **entrega a ele**, com a conferência do robô. Veja [Documentos da tarefa](/escritorio/documentos-da-tarefa/).
- **Anexos** — arquivos da tarefa.
- **Protocolos** — documentos entregues ao cliente com registro de quem viu e baixou. Veja [Guias e protocolos](/escritorio/guias-e-protocolos/).
- **Histórico** — tudo o que aconteceu, com quem e quando.

As abas trocam também pelas setas do teclado.

## Excluir, desconsiderar e reconsiderar
O que já aconteceu numa tarefa fica guardado, como prova para o futuro. Por isso:

- **Excluir tarefa** só aparece enquanto a tarefa não tem movimentação: nenhum comentário, documento, aviso enviado ao cliente ou mudança feita por alguém. É para o Admin e o Gerente, e a exclusão fica registrada.
- **Desconsiderado** é o caminho para as demais. O Tramita pede o **motivo**. A tarefa sai das pendências, o cliente deixa de ser cobrado por ela, e a conversa e os arquivos continuam guardados.
- **Reconsiderar** traz de volta uma tarefa desconsiderada, também com motivo. Só o **Admin** pode. Se outra tarefa foi gerada no lugar dela, não dá para reconsiderar enquanto a nova existir; a tarefa mostra o link da outra.

## Assumir uma tarefa
Ao abrir a tarefa de um colega, a gaveta avisa *Esta tarefa está com outro colaborador* e oferece **Assumir**. O colega recebe um aviso. O Colaborador só assume se tiver **Ver o trabalho dos colegas do departamento** marcado no cadastro, e só tarefas dos departamentos dele.

Para cobrir uma ausência de uma vez: em **Filtros › Colaborador**, escolha a pessoa (com o filtro em **Meu departamento**). Aparece **Assumir todas as abertas de *nome***.

## Concluir uma OS atrasada
Ao concluir uma ordem de serviço depois do prazo interno — pela gaveta ou arrastando para **Concluído** no Kanban —, o Tramita pede o **motivo do atraso** (cadastrado em [Motivos de atraso](/configuracoes/motivos-de-atraso/)). Desistir deixa a tarefa como estava.

## Teclado no Kanban
- **Enter** abre a tarefa.
- **Espaço** pega o cartão; as **setas** levam a outra coluna; **Espaço** solta; **Esc** cancela.
