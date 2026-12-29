---
title: Usuários
description: Cadastrar a equipe do escritório, convidar por link ou gerar senha, perfis e departamentos, reenviar convite, redefinir senha, transferir responsabilidades e desativar.
sidebar:
  order: 8
---

**Usuários** (menu à esquerda, só para o **Admin**) é onde fica a equipe do escritório. Cada pessoa entra com o próprio e-mail e senha, e o perfil e os departamentos definem o que ela vê ([perfis](/comeco/perfis/)).

## Cadastrar uma pessoa
Clique em **Novo usuário**. O painel pede:

- **Nome**, **E-mail** (é o login da pessoa) e **Telefone** (opcional — com DDD; usado para avisos por WhatsApp e para o convite).
- **Perfil**:
  - **Colaborador** — trabalha nas próprias tarefas.
  - **Gerente** — vê e redistribui o trabalho dos departamentos dele e pode liberar uma OS antes da dependência.
- **Departamentos** — pelo menos um. Definem os clientes e o trabalho que a pessoa enxerga. Para o Colaborador há ainda **Ver o trabalho dos colegas do departamento**, útil para cobrir uma falta e assumir tarefas de quem está fora.
- **Acesso** — como a pessoa vai entrar:
  - **Enviar convite** (padrão) — a pessoa recebe um link por e-mail para criar a própria senha. Se o escritório usa WhatsApp ([notificações](/configuracoes/notificacoes/)) e o telefone foi informado, o link vai também por WhatsApp. O link vale **48 horas** e só funciona uma vez.
  - **Gerar senha agora** — o Tramita cria uma senha provisória e mostra **uma única vez** para você repassar. Ela não aparece de novo.

Ao cadastrar por convite, o Tramita confirma por onde a mensagem saiu (e-mail, WhatsApp ou os dois). Se nada saiu — por exemplo, o e-mail estava fora do ar —, o cadastro fica salvo e aparece um aviso: use **Reenviar convite** daqui a pouco ou gere uma senha provisória.

:::tip[Cliente com dificuldade com senha?]
O convite evita ditar senha por telefone: a própria pessoa cria a dela, vendo o que digita e com as regras acendendo na tela. Veja [Criar a senha pelo link](/portal/entrar/#criar-a-senha-pelo-link).
:::

## A lista
Cada linha mostra a pessoa (nome, e-mail, telefone), o perfil e o que ela vê: os departamentos, **Todos os departamentos** para o Admin, ou **Sem departamento** em vermelho quando falta escolher um. **Vê o trabalho da equipe** indica o Colaborador que enxerga as tarefas dos colegas.

**Convite pendente** aparece ao lado do nome de quem ainda não criou a senha — inclusive se o convite já venceu. É o sinal para reenviar.

No topo: **Ativos · Desativados**, busca por nome ou e-mail e filtros por perfil e departamento.

## Ações de cada pessoa
**Editar** abre o mesmo painel do cadastro. Em **⋯ (Mais ações)**:

- **Reenviar convite** — só para quem tem convite pendente. Manda um link novo; o anterior deixa de valer. Dá para reenviar de novo depois de um minuto.
- **Redefinir senha** — gera uma senha provisória (mostrada uma vez). A senha antiga deixa de funcionar, a pessoa sai de todas as sessões e um convite pendente é cancelado.
- **Transferir responsabilidades** — veja abaixo.
- **Desativar** — a pessoa perde o acesso; o histórico continua registrado e dá para **Reativar** em **Desativados**.

Trocar o **e-mail** de alguém encerra as sessões abertas e cancela links de senha enviados ao endereço antigo. Se a pessoa ainda tinha convite pendente, um convite novo sai para o e-mail novo.

O Admin não é editado nem desativado por esta tela; dele só se transferem responsabilidades.

## Transferir responsabilidades
Antes de desativar quem é responsável por clientes (ou numa troca de carteira), use **Transferir responsabilidades**. A tela lista os clientes da pessoa — código, nome, departamentos, quantos processos e tarefas abertas — com busca e filtro por departamento.

1. Marque os clientes (ou **Selecionar todos**).
2. Escolha em **Transferir para…** quem assume.
3. Decida se vão junto **Incluir processos** e **Incluir tarefas abertas**. Processos não têm departamento, então só são transferidos com o filtro em **Todos os departamentos**.
4. Clique em **Transferir N cliente(s)**.

Quando a pessoa não tem mais clientes, processos nem tarefas abertas, a própria tela oferece **Desativar colaborador**. Tentar desativar alguém que ainda responde por clientes avisa e leva para cá.

## Regras da senha
Toda senha nova — criada pelo link, trocada em **Meu Perfil** ou definida pelo escritório — precisa ter:

- pelo menos **8 caracteres**;
- pelo menos **uma letra**;
- pelo menos **um número**;
- pelo menos **um caractere especial** (como `! @ # $ %`).

Senhas antigas continuam funcionando; a regra vale quando uma senha nova é definida.

## Esqueci minha senha
Na tela de login, **Esqueci minha senha** pede o e-mail e envia um link para criar uma nova senha, válido por **60 minutos**. A resposta é sempre a mesma, exista o e-mail ou não — por segurança, a tela não revela quem está cadastrado. Vale para a equipe e para o portal.
