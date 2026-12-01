---
title: Tarefas recorrentes
description: As obrigações que o Tramita gera sozinho para cada cliente — periodicidade, vencimento e meta, fim de semana e feriado, abrangência por estado ou cidade, documentos, avisos, vínculos e geração.
sidebar:
  order: 4
---

**Configurações › Tarefas recorrentes** (Admin) cadastra as obrigações do escritório — folha, DAS, ICMS, DCTFWeb — para o Tramita **gerar a tarefa sozinho para cada cliente vinculado**, no mês, trimestre ou ano. Cada tarefa recorrente é um modelo; as tarefas geradas aparecem em [Tarefas](/escritorio/tarefas/).

## Identificação
**Nome** (ex.: Folha de pagamento), **Departamento**, **Prioridade** e **Instruções para a equipe** (ex.: "conferir horas extras e faltas antes de fechar a folha"), que aparecem na descrição de cada tarefa gerada.

## Periodicidade e datas
- **Periodicidade** — **Mensal**, **Trimestral** (escolha os meses: Jan/Abr/Jul/Out, Fev/Mai/Ago/Nov ou Mar/Jun/Set/Dez), **Anual** ou **Semanal** (uma tarefa por semana, sem prévia mensal).
- **Vence todo dia** — o dia do vencimento legal.
- **Refere-se a (competência)** — **Mesmo mês**, **Mês anterior**, 2 ou 3 meses antes. Ex.: a folha de outubro vence em novembro → "Mês anterior".
- **Meta interna** — dias em relação ao vencimento. Negativo = antes: **-2** = dois dias antes.
- **Se o vencimento cair no fim de semana** e **Se a meta cair no fim de semana** — **Manter**, **Antecipar** (para o dia útil anterior) ou **Adiar** (para o próximo). Os [feriados](/configuracoes/feriados/) contam como dia não útil.
- **Criar a tarefa no dia** — quando a tarefa aparece para a equipe. Se for depois do vencimento no mesmo mês, ela já nasce vencida — o formulário avisa.

**Próximas gerações** mostra, enquanto você preenche, as próximas datas: **Criada**, **Meta** e **Vence**.

## Abrangência do vencimento
Nem toda obrigação vence no mesmo dia para todo mundo:

- **Federal** — mesma data para todos os clientes.
- **Estadual** — a data acima é a padrão; cadastre as **UFs** que vencem em outro dia (e, se quiser, com outra regra de fim de semana). Vale o estado do cadastro do cliente.
- **Municipal** — o mesmo, por **cidade**.

Com **Só para os locais listados**, cliente de outro estado (ou cidade) **não recebe** a tarefa — ela aparece em "Gerações que falharam" como fora dos locais. Trocar a abrangência apaga as datas por estado/cidade já cadastradas (o Tramita pede confirmação).

Por isso o cadastro do cliente exige **estado e cidade** ([Clientes](/escritorio/clientes/#empresa)).

## Documentos
O que o cliente envia e o que o escritório entrega em cada período:

- **A cobrar do cliente** (ex.: Ponto do mês) — vira pedido no portal a cada geração.
- **A entregar ao cliente** (ex.: Holerites, Guia FGTS). Em cada entrega: **Guia de pagamento** (o cliente marca como paga no portal) e **Robô de leitura** (quando o robô ler esse tipo de documento, sugere esta entrega — veja [Leitura de documentos](/escritorio/leitura-de-documentos/)).

## Comportamento
- **O cliente pode ver esta tarefa** — aparece no portal com os documentos e a conversa.
- **Concluir automaticamente** — quando todos os documentos forem resolvidos e entregues.
- **Avisar o cliente por WhatsApp** / **por e-mail** — as mensagens desta tarefa também vão por esse canal (respeitando as [notificações](/configuracoes/notificacoes/) do escritório).
- **Template ativo** — desligado, para de gerar tarefas novas; as existentes continuam.

## Vínculos e geração
Em cada tarefa recorrente, **Vincular novo cliente** escolhe para quem ela é gerada. A lista dos vinculados mostra a cidade e o estado de cada um e marca **Fora dos locais** quem não receberá a tarefa pela abrangência.

A geração é **automática**, no dia configurado. O histórico mostra, por **mês de vencimento**, o que foi gerado e o que falhou (com o motivo). Dá para:

- **Gerar selecionados** — os clientes que ficaram sem a tarefa daquele mês;
- **Regenerar selecionados** — apaga e gera de novo quem já tem a tarefa, usando a configuração atual. Só funciona para tarefa sem movimentação (sem comentário, anexo ou mudança de coluna).

Uma tarefa gerada também tem **Gerar de novo** na própria gaveta, com a mesma regra.

### Geração manual
**Configurações › Geração manual** gera um **mês de vencimento** inteiro, de todas as recorrências ativas de uma vez — para recuperar uma geração que falhou ou adiantar o mês. O item do menu mostra quantas gerações falharam. **Resultado da última execução** resume o que saiu.

Excluir uma tarefa recorrente só é possível sem clientes vinculados; as tarefas já geradas continuam.
