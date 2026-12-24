---
title: Implantação passo a passo
description: A ordem para deixar o escritório pronto no Tramita, do primeiro acesso ao cliente no portal.
---

Esta é a ordem que evita retrabalho: cada passo usa o que o anterior criou. Tudo fica em **Configurações** (menu à esquerda), exceto Usuários e Clientes, que têm item próprio no menu.

## 1. Departamentos
Em **Configurações › Departamentos**, crie as áreas que atendem os clientes — por exemplo Fiscal, Pessoal, Contábil e Legalização. É por elas que o Tramita decide quem vê o quê. [Mais sobre departamentos](/configuracoes/departamentos/).

## 2. A equipe
Em **Usuários**, cadastre cada pessoa com o perfil (Gerente ou Colaborador) e os departamentos dela. O padrão é **Enviar convite**: a pessoa recebe um link por e-mail (e WhatsApp, se configurado) e cria a própria senha. Se preferir, **Gerar senha agora** mostra uma senha provisória **uma vez** para você repassar. [Mais sobre usuários](/escritorio/usuarios/).

## 3. Feriados do escritório
Em **Configurações › Feriados**, cadastre os feriados locais do escritório. Eles contam nos prazos em dias úteis e na antecipação de vencimentos. [Mais sobre feriados](/configuracoes/feriados/).

## 4. Como e quando avisar
- **Configurações › Notificações**: quais avisos saem e por qual canal (WhatsApp e e-mail).
- **Configurações › Mensagens**: o texto de cada aviso, se quiser trocar o texto padrão.

[Mais sobre avisos](/configuracoes/notificacoes/).

## 5. O trabalho que se repete
Em **Configurações › Tarefas recorrentes**, cadastre cada obrigação (DAS, folha, ICMS, DCTFWeb...) com periodicidade, dia de vencimento — e as exceções por estado ou cidade —, departamento, documentos que o cliente deve enviar e documentos que o escritório entrega. No topo da tela, confira o **dia de geração** do escritório. [Mais sobre tarefas recorrentes](/configuracoes/tarefas-recorrentes/).

## 6. Serviços avulsos e processos
- **Modelos de OS**: serviços pontuais (certidão, alteração de endereço...), com prazo interno.
- **Modelos de processo**: trabalhos em etapas (abertura de empresa, alteração contratual...), com as OS de cada etapa.

[Modelos de OS](/configuracoes/modelos-de-os/) · [Modelos de processo](/configuracoes/modelos-de-processo/).

## 7. Clientes
Em **Clientes › Novo cliente**, cadastre cada empresa ou pessoa. O cadastro tem três partes:
1. **Empresa** — CNPJ (o Tramita busca os dados), código do seu sistema, endereço com estado e cidade;
2. **Departamentos** — quais atendem o cliente e o responsável de cada um no escritório;
3. **Acesso ao portal** — as pessoas da empresa que vão acompanhar, e de quais departamentos.

Muitos clientes de uma vez? Use **Clientes › Importar planilha**: baixe o modelo do escritório, preencha uma linha por cliente e confira a prévia antes de importar. Os contatos entram sem convite; envie os convites quando o portal estiver pronto para os clientes. [Importar clientes por planilha](/escritorio/importar-clientes/).

[Mais sobre clientes](/escritorio/clientes/).

## 8. Vincular as obrigações aos clientes
Em cada tarefa recorrente, **Vínculos e geração** liga de uma vez os clientes que têm aquela obrigação e gera os primeiros meses. Para um cliente só, use a aba **Tarefas recorrentes** do cadastro dele. A partir daí as tarefas nascem sozinhas a cada período. [Como vincular](/configuracoes/tarefas-recorrentes/#vínculos-e-geração).

## 9. Robô de documentos (opcional)
Em **Configurações › Modelos de documento**, ensine o robô a reconhecer as guias que vocês emitem. Ele passa a conferir CNPJ, competência, valor e vencimento de cada PDF antes de chegar ao cliente. [Mais sobre o robô](/escritorio/leitura-de-documentos/).

:::tip[Pronto]
Com isso o escritório trabalha pela tela **Tarefas**, e o cliente acompanha pelo portal. Cada pessoa do cliente cadastrada por convite recebe um e-mail (e WhatsApp, se configurado) com o link para criar a senha — veja [Entrar no portal](/portal/entrar/). Se você definiu a senha no cadastro, repasse o endereço [app.tramita.autohubs.com.br](https://app.tramita.autohubs.com.br/login), o e-mail e a senha.
:::
