---
title: Processos
description: Trabalhos em etapas — abertura, alteração, encerramento —, com colunas, OS e dependências; abrir um processo, o quadro e a lista de processos.
sidebar:
  order: 3
---

Um **processo** é um trabalho em etapas para um cliente: abertura de empresa, alteração contratual, encerramento, regularização. Ele é um quadro (Kanban) com colunas — as etapas — e as tarefas e [OS](/escritorio/ordens-de-servico/) de cada etapa.

## A lista de processos
**Processos** (menu à esquerda) mostra os processos agrupados por situação, com o responsável e o prazo (*"Vence em 3 dias"*, *"Vencido há 2 dias"*). Filtros: busca por processo ou cliente, **cliente**, **etapa** (coluna), **responsável** e **Vencem em 7 dias**. **Sem OS ativas** marca o processo cujas OS já terminaram — bom sinal para encerrá-lo.

## Abrir um processo
**Novo processo**:

- **Cliente** e **Título do processo** (ex.: Abertura de empresa LTDA).
- **Modelo de processo** — com um modelo ([Modelos de processo](/configuracoes/modelos-de-processo/)), o processo nasce com as colunas, as OS e as dependências dele. **Sem modelo** cria só três colunas padrão.
- **Competência** — pedida quando alguma OS do modelo é de um período.
- **Prazo estimado de conclusão** (opcional).

O cliente também pode pedir um processo pelo portal, se o modelo permitir — a aprovação da [solicitação](/escritorio/solicitacoes/) abre o processo.

## O quadro do processo
Cada coluna é uma etapa. Arrastar uma tarefa de coluna (com o mouse, ou pelo teclado: **Espaço** pega, setas movem, **Espaço** solta, **Esc** cancela) pode:

- mudar a **situação** da tarefa, se a coluna tiver um efeito (por exemplo, a coluna "Aguardando órgão" marcar **Com Impedimento**);
- **pedir documentos ao cliente** que a coluna tem configurados;
- **avisar o cliente**, se a coluna estiver marcada para notificar.

Arrastar dentro da mesma coluna só reordena — sem aviso nem histórico.

No quadro:
- **Adicionar tarefa em _coluna_** — uma tarefa simples (nome, departamento, competência).
- **Adicionar OS** — uma OS de um modelo usado em processos, em qual coluna e de qual OS ela depende.
- Busca por tarefa e filtros por **prioridade** e **competência**.

Clicar numa tarefa abre a [gaveta da tarefa](/escritorio/tarefas/#a-gaveta-da-tarefa).

## OS que dependem de outras
Uma OS que depende de outra nasce **aguardando** e só começa — e só aparece para o cliente — quando a anterior termina. O Gerente pode liberá-la antes ([Dependência](/escritorio/ordens-de-servico/#dependência)).

## Prazo e atraso do processo
O processo tem um prazo interno em dias úteis (do modelo). Concluído fora dele, o Tramita pede o **Motivo do atraso do processo** ([motivos de atraso](/configuracoes/motivos-de-atraso/)).
