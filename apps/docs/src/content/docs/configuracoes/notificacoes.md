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

Os avisos saem do endereço notificacoes@autohubs.com.br. Depois de salvar o token, dá para mandar um **WhatsApp de teste**. As mudanças só valem depois de **Salvar configurações**.

Desligar um canal aqui desliga para tudo. Cada [tarefa recorrente](/configuracoes/tarefas-recorrentes/#comportamento) ainda escolhe se o aviso de tarefa criada ou atualizada usa WhatsApp e e-mail; os outros avisos dela seguem só esta tela.

### Avisos
Ligue ou desligue cada um. As chaves valem para **WhatsApp e e-mail**: o **sino** do portal toca de qualquer jeito, menos em **Tarefa movida**. Os avisos para a **equipe** saem só por e-mail; a exceção é o **Resumo diário de prazos**, que sai também por WhatsApp.

**Avisos de tarefas** (para o cliente): **Tarefa criada** (as recorrentes geradas juntas vão em **uma mensagem só** por cliente, com a lista; o texto é o do aviso **Tarefas recorrentes criadas**, em Mensagens; o aviso pedido em **Atualizar tarefas geradas** sai mesmo com esta chave desligada), **Tarefa movida** (mudou de etapa; a etapa marcada com **Notificar cliente** no [modelo de processo](/configuracoes/modelos-de-processo/#colunas-etapas) avisa mesmo com esta chave desligada), **Tarefa concluída** (movendo para a etapa de conclusão, mudando a situação ou por conclusão automática; quando é a entrega de um documento que conclui a tarefa, o cliente recebe só o aviso do documento; as **recorrentes** concluídas em seguida vão em **uma mensagem só** por cliente, cerca de 5 minutos depois da última e no máximo 30 minutos depois da primeira, com o texto do aviso **Tarefas recorrentes concluídas**, em Mensagens; quando é uma só, sai o texto de **Tarefa concluída**), **Tarefa com impedimento** (também quando você pede mais um documento numa tarefa que já estava com impedimento: sai cerca de 5 minutos depois, juntando os pedidos seguidos num aviso só), **Comentário adicionado** (nos dois sentidos: a equipe escreve e o cliente é avisado; o cliente escreve e o responsável recebe por e-mail), **Documento rejeitado**.

**Avisos de solicitações**: **Solicitação criada** (para a equipe), **Solicitação aprovada**, **Solicitação rejeitada**, **Precisa de mais informação**, **Solicitação cancelada** (já aprovada, cancelada pelo escritório), **Comentário em solicitação** (também nos dois sentidos).

**Avisos de protocolos e vencimentos**: **Protocolo criado ou atualizado** (documento novo, ou arquivo, valor ou vencimento corrigido) e **Lembrete na véspera do vencimento** (às 9h, um e-mail por empresa com as guias ainda não pagas e os documentos ainda não enviados que vencem no dia seguinte; não sai por WhatsApp. O que o cliente resolver antes não entra).

**Avisos de aprovação do cliente**: **Pedido de aprovação** (ao cliente) e **Cliente pediu ajuste** (a quem pediu a aprovação).

**Avisos para a equipe**: **Tarefa assumida por um colega** (cobertura de falta).

**Avisos de tarefas recorrentes**: **Falha na geração de tarefa recorrente** (para os administradores).

### Alertas de SLA
Os prazos dos alertas da equipe, de 0 a 90 dias:

- **Aviso de meta** — quantos dias antes da meta a tarefa começa a ser avisada.
- **Aviso crítico** — quantos dias antes do vencimento ela passa a **Prazo crítico**.
- **Alerta de fechamento tardio** — quantos dias uma tarefa pode ficar parada antes de ser concluída. Acima disso, ela conta como indício de fechamento tardio na [Produtividade](/escritorio/dashboard/#produtividade).
- **Alerta de protocolo sem visualização** — quantos dias antes do vencimento um documento que o cliente não abriu entra no resumo diário.

**Resumo diário de prazos** — em vez de um aviso por tarefa, envia **um** e-mail/WhatsApp por dia (às 8h) com as tarefas de prazo próximo, os documentos ainda não vistos pelo cliente e as recorrentes que não foram geradas. Vai para o responsável de cada tarefa; sem responsável ativo, para os Admins e os Gerentes do departamento.

**Som customizado do escritório** — um arquivo MP3 ou WAV, de até 500 KB. Cada pessoa escolhe se usa esse som em [Meu Perfil](/escritorio/avisos-e-perfil/#alertas-de-prazo).

### Histórico de envios
A aba **Histórico de envios** mostra cada aviso enviado (ou que falhou), com evento, destinatário, canal e data. Busque por evento ou destinatário, ou filtre pela situação.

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
**Configurações › Mensagens** (Admin) edita o **texto de cada aviso**, por WhatsApp e por e-mail. Sem personalizar, vale o texto padrão do sistema. Avisos que só saem por e-mail não mostram o texto de WhatsApp.

Escolha o aviso, edite o texto e use as **variáveis** — trechos entre chaves duplas que o Tramita preenche em cada envio, como `{{clientName}}` (nome do cliente), `{{orgName}}` (nome do escritório), `{{taskTitle}}`, `{{fromColumn}}` e `{{toColumn}}` (etapa anterior e nova etapa), `{{portalUrl}}` (link do portal), autor e texto do comentário. Cada aviso mostra só as variáveis que ele preenche.

A **prévia** mostra a mensagem como o cliente vai receber. Se o texto usa uma variável que aquele aviso não preenche (ou digitada errado), a tela avisa que o trecho sai vazio no envio. **Voltar ao texto padrão** apaga a personalização.
