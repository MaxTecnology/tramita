---
title: Modelos de processo
description: As etapas (colunas) e as OS de cada tipo de processo, com efeito na situação, documentos e aviso ao cliente por coluna, dependências entre OS, prazo e pedido pelo portal.
sidebar:
  order: 6
---

**Configurações › Modelos de processo** (Admin) define cada tipo de [processo](/escritorio/processos/) — abertura de empresa, alteração contratual —: o processo aberto já nasce com as etapas e as OS do modelo.

## Dados do modelo
- **Nome** (ex.: Abertura de empresa) e **Descrição**.
- **Prazo do processo (dias úteis)** — vazio = sem prazo.
- **Cliente pode solicitar** — o modelo aparece na lista de serviços do portal; a aprovação da solicitação abre o processo. Exige o **Departamento que avalia os pedidos**.
- **Ativo** — inativo não aparece para abrir novos processos; os já abertos continuam.

## Colunas (etapas)
Cada coluna tem:

- **Título da coluna**.
- **Tipo** — o efeito na situação da tarefa que entra nela: **Fase (sem efeito no status)**, **Aberto**, **Iniciado**, **Com Impedimento**, **Desconsiderado** ou **Concluído**.
- **Notificar cliente** — avisa o cliente quando uma tarefa entra na coluna.
- **Documentos** — pedidos ao cliente quando uma tarefa entra na coluna (sem repetir se ela passar de novo pela mesma coluna).

## OS do modelo
As OS **nascem ao abrir o processo**. Para cada uma: o **modelo de OS** (só os marcados como "Dentro de processos" em [Modelos de OS](/configuracoes/modelos-de-os/)), a **coluna** onde nasce e de quais outras OS ela **depende**. Uma OS que depende de outra só começa quando a outra termina. O Tramita recusa **dependência circular** (A espera B que espera A).

Sem nenhuma OS, o processo nasce só com as colunas.

## A lista
Mostra o prazo interno e se o cliente pode solicitar. **Desativar** tira o modelo da abertura de processos novos; os abertos continuam.
