---
title: Dashboard
description: A visão geral do escritório, a produtividade da equipe e a situação dos documentos enviados aos clientes.
sidebar:
  order: 0
---

O **Dashboard** é a primeira tela da equipe. Tem três abas: **Visão geral**, **Produtividade** e **Protocolos**. No topo, o Admin e o Gerente também veem o aviso de [tarefas recorrentes que não foram geradas](/configuracoes/tarefas-recorrentes/#tarefas-faltando).

## Visão geral
Os números seguem [o que cada perfil vê](/comeco/perfis/):

- **Processos ativos**, **Atrasados**, **Concluídos no mês** e **Tarefas urgentes abertas**;
- as **guias não pagas**, que levam à [lista delas](/escritorio/guias-e-protocolos/#guias-não-pagas);
- **Tarefas por status** — quantas estão em cada situação;
- **Em risco** — os processos vencidos ou perto de vencer, com o prazo de cada um.

## Produtividade
O que a equipe concluiu num período: **7 dias**, **30 dias**, **90 dias**, **Mês atual** ou **Personalizado** (de/até). O Colaborador vê só os próprios números; o Gerente, os dos departamentos dele; o Admin, os de todos. Os dois filtram por **departamento** e **pessoa**. **Tipo** separa processos, OS avulsas e recorrentes.

A tabela pode ser vista por pessoa ou por departamento:

| Coluna | O que mostra |
|---|---|
| **Volume** | Quantas tarefas foram concluídas: de um lado as OS e as tarefas de processo, do outro as recorrentes. |
| **% Meta** | Quantas terminaram até a meta interna. |
| **% Vencimento** | Quantas terminaram até o vencimento. |
| **Tempo médio** | Dias até concluir. |
| **Carga atual** | O que está aberto agora. |
| **Impedimento** | Quantas ficaram paradas com impedimento, e por quantos dias. |

Embaixo da tabela aparece quantas tarefas têm **indício de fechamento tardio**: ficaram paradas muitos dias antes de serem concluídas. O limite de dias é definido em [Alertas de SLA](/configuracoes/notificacoes/#alertas-de-sla).

Os outros dois quadros são das OS e dos processos:

- **Atrasos por motivo** — quantos atrasos cada [motivo](/configuracoes/motivos-de-atraso/) explica, e quantos ainda estão sem motivo.
- **Tempo médio: escritório × cliente** — por modelo, quantos dias úteis o trabalho ficou com o escritório e quantos ficou esperando o cliente.

Para o Gerente, contam as OS dos departamentos dele e os processos que têm alguma tarefa deles.

## Protocolos
Quantos documentos enviados estão em cada situação (**Enviados**, **Visualizados**, **Baixados**…) e a lista deles. Clicar num documento abre a tarefa de onde ele saiu.
