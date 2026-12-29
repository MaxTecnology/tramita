---
title: Notificações e mensagens
description: Quais avisos automáticos saem, por WhatsApp e e-mail, a conexão do WhatsApp, o resumo diário de prazos, o histórico de envios e o texto de cada aviso.
sidebar:
  order: 8
---

## Notificações
**Configurações › Notificações** (Admin) decide **quais avisos automáticos saem e por qual canal**, e guarda o histórico do que foi enviado. O texto de cada aviso fica em [Mensagens](#mensagens).

### Canais
- **Habilitar WhatsApp** — envio pela conta **MaximizeBot** do escritório: cole o token (`Bearer <token>`) da sua conta. Os avisos saem para o WhatsApp cadastrado das pessoas. Deixar o campo em branco mantém o token salvo; para trocar, cole o novo; para tirar, use **Remover token** e salve (sem token, os avisos por WhatsApp param).
- **Habilitar E-mail** — envio por e-mail; dá para mandar um **e-mail de teste**.

Desligar um canal aqui desliga para tudo. Cada [tarefa recorrente](/configuracoes/tarefas-recorrentes/#comportamento) ainda escolhe se os avisos dela usam WhatsApp e e-mail.

### Avisos
Ligue ou desligue cada um:

**Avisos de tarefas** (para o cliente): **Tarefa criada** (as recorrentes geradas juntas vão em **uma mensagem só** por cliente, com a lista; o texto é o do aviso **Tarefas recorrentes criadas**, em Mensagens; o aviso pedido em **Atualizar tarefas geradas** sai mesmo com esta chave desligada), **Tarefa movida** (mudou de etapa), **Tarefa concluída** (movendo para a etapa de conclusão, mudando a situação ou por conclusão automática; quando é a entrega de um documento que conclui a tarefa, o cliente recebe só o aviso do documento; as **recorrentes** concluídas em seguida vão em **uma mensagem só** por cliente, cerca de 5 minutos depois da última e no máximo 30 minutos depois da primeira, com o texto do aviso **Tarefas recorrentes concluídas**, em Mensagens; quando é uma só, sai o texto de **Tarefa concluída**), **Tarefa com impedimento** (também quando você pede mais um documento numa tarefa que já estava com impedimento: sai cerca de 5 minutos depois, juntando os pedidos seguidos num aviso só), **Comentário adicionado**, **Documento rejeitado**.

**Avisos de solicitações**: **Solicitação criada** (para a equipe), **Solicitação aprovada**, **Solicitação rejeitada**, **Precisa de mais informação**, **Solicitação cancelada** (já aprovada, cancelada pelo escritório), **Comentário em solicitação**.

**Avisos de protocolos e vencimentos**: **Protocolo criado ou atualizado** (documento novo, ou arquivo, valor ou vencimento corrigido) e **Lembrete na véspera do vencimento** (às 9h, um e-mail por empresa com as guias ainda não pagas e os documentos ainda não enviados que vencem no dia seguinte; não sai por WhatsApp. O que o cliente resolver antes não entra).

**Avisos de aprovação do cliente**: **Pedido de aprovação** (ao cliente) e **Cliente pediu ajuste** (a quem pediu a aprovação).

**Avisos para a equipe**: **Tarefa assumida por um colega** (cobertura de falta) e **Falha na geração de tarefa recorrente** (para os administradores).

**Alertas de SLA** — **Resumo diário de prazos**: em vez de um aviso por tarefa, envia **um** e-mail/WhatsApp por dia (às 8h) listando as tarefas com prazo próximo.

### Histórico de envios
A lista de envios mostra cada aviso enviado (ou que falhou), com evento, destinatário, canal e data. Busque por evento ou destinatário.

- **Enviado** — o provedor (WhatsApp ou e-mail) aceitou a mensagem.
- **Pendente** — está saindo agora ou teve uma falha passageira. O Tramita tenta de novo sozinho, até quatro vezes em cerca de uma hora e meia.
- **Falhou** — não vai mais sair. Número ou e-mail recusado não é repetido: confira o cadastro da pessoa.

Alguns motivos aparecem junto do aviso:

- **Sem confirmação do provedor** — o WhatsApp não respondeu ou o envio foi interrompido no meio, e a mensagem **pode ter chegado**. Para o cliente não receber duas vezes, o Tramita não reenvia. Se for importante, confirme com ele.
- **Não enviado: o aviso passou de 24 horas na fila** — depois de uma parada longa, o aviso antigo não sai mais.

:::tip[Convites e senha]
Os links de convite e de redefinição de senha não dependem destes interruptores: o e-mail sempre sai, e o WhatsApp sai no convite quando **Habilitar WhatsApp** está ligado e a pessoa tem telefone ([Usuários](/escritorio/usuarios/#cadastrar-uma-pessoa)).
:::

## Mensagens
**Configurações › Mensagens** (Admin) edita o **texto de cada aviso**, por WhatsApp e por e-mail. Sem personalizar, vale o texto padrão do sistema.

Escolha o aviso, edite o texto e use as **variáveis** — trechos entre chaves duplas que o Tramita preenche em cada envio, como `{{clientName}}` (nome do cliente), `{{orgName}}` (nome do escritório), `{{taskTitle}}`, `{{fromColumn}}` e `{{toColumn}}` (etapa anterior e nova etapa), `{{portalUrl}}` (link do portal), autor e texto do comentário. Cada aviso mostra só as variáveis que ele preenche.

A **prévia** mostra a mensagem como o cliente vai receber. **Campos que saem vazios** avisa sobre variáveis que aquele aviso não preenche (ou digitadas errado). **Voltar ao texto padrão** apaga a personalização.
