---
title: Processos
description: Trabalhos em etapas — abertura, alteração, encerramento —, com colunas, OS e dependências; abrir um processo, o quadro e a lista de processos.
sidebar:
  order: 3
---

Um **processo** é um trabalho em etapas para um cliente: abertura de empresa, alteração contratual, encerramento, regularização. Ele é um quadro (Kanban) com colunas — as etapas — e as tarefas e [OS](/escritorio/ordens-de-servico/) de cada etapa.

## A lista de processos
**Processos** (menu à esquerda) mostra os processos em grupos: **Atrasados**, **Vencem em 7 dias**, **Em andamento** e **Concluídos**, com o responsável e o prazo. Filtros: busca por processo ou cliente, **cliente**, **etapa** (coluna), **responsável** (Admin e Gerente) e **Só atrasados**. **Sem OS ativas** marca o processo cujas OS foram todas desconsideradas.

## Abrir um processo
**Novo processo** (Admin e Gerente):

- **Cliente** e **Título do processo** (ex.: Abertura de empresa LTDA).
- **Modelo de processo** — com um modelo ([Modelos de processo](/configuracoes/modelos-de-processo/)), o processo nasce com as colunas, as OS e as dependências dele. **Sem modelo** cria só três colunas padrão.
- **Competência** — pedida quando alguma OS do modelo é de um período.
- **Prazo estimado de conclusão** (opcional).

O cliente também pode pedir um processo pelo portal, se o modelo permitir — a aprovação da [solicitação](/escritorio/solicitacoes/) abre o processo.

## O quadro do processo
Cada coluna é uma etapa. Arrastar uma tarefa de coluna (com o mouse, ou pelo teclado: **Espaço** pega, setas movem, **Espaço** solta, **Esc** cancela) pode:

- mudar a **situação** da tarefa, se a coluna tiver um efeito (por exemplo, a coluna "Aguardando órgão" marcar **Com Impedimento**);
- **pedir documentos ao cliente** que a coluna tem configurados;
- **avisar o cliente** — pelo sino, WhatsApp e e-mail, quando o aviso **Tarefa movida** está ligado em [Notificações](/configuracoes/notificacoes/). A coluna marcada com **Notificar cliente** avisa mesmo com ele desligado.

Arrastar dentro da mesma coluna só reordena — sem aviso nem histórico.

No quadro:
- **Adicionar tarefa em _coluna_** — uma tarefa simples (nome e departamento).
- **Adicionar OS** — uma OS de um modelo usado em processos, em qual coluna e de qual OS ela depende.
- Busca por tarefa e filtros por **prioridade** e **competência**.
- **Tempo por etapa** — quantos dias úteis o processo passou em cada coluna e, em cada OS, quantos foram do escritório e quantos esperando o cliente.

Clicar numa tarefa abre a [gaveta da tarefa](/escritorio/tarefas/#a-gaveta-da-tarefa).

## OS que dependem de outras
Uma OS que depende de outra nasce **aguardando** e só começa quando a anterior termina. No portal, o cliente já a vê no quadro do processo como **Aguardando outra etapa**, e o aviso só sai quando ela é liberada. O Gerente pode liberá-la antes ([Dependência](/escritorio/ordens-de-servico/#dependência)).

## Prazo e atraso do processo
O processo tem um prazo interno em dias úteis (do modelo). Concluído fora dele, o Tramita pede o **Motivo do atraso do processo** ([motivos de atraso](/configuracoes/motivos-de-atraso/)). Quem concluiu sem informar pode registrar depois: o processo fica marcado até o motivo ser escolhido.
