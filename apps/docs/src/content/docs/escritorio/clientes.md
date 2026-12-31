---
title: Clientes
description: Cadastrar empresas (PJ) e pessoas (PF) — busca de CNPJ, cidade, departamentos com responsável, acesso ao portal com convite — e desativar ou reativar.
sidebar:
  order: 7
---

**Clientes** (menu à esquerda) lista as empresas e pessoas que o escritório atende, com o documento, a cidade e o contato. Busca por **nome, código, CPF ou CNPJ** (com ou sem pontuação) e filtro **Empresas (PJ) · Pessoas (PF)**. **Mostrar desativados** traz também os desativados, marcados como **Desativado**.

## Novo cliente
**Novo cliente** abre o cadastro em três abas. Um ponto vermelho marca a aba incompleta, e **Cadastrar** só libera com as três prontas (ao editar, o botão é **Salvar**).

### Empresa
- **Pessoa Jurídica** ou **Pessoa Física**.
- **Código (ERP)** — o código do cliente no seu sistema contábil. Obrigatório e único no escritório.
- PJ: **CNPJ** com **Buscar CNPJ**, que preenche a razão social e o endereço a partir da Receita (conferir antes de salvar). Também **Razão social**, **Inscrição Estadual**, **CEP**, **bairro**, **logradouro** e **número** (obrigatórios) e **complemento**.
- PF: **CPF** (válido) e, se tiver, **CEI/CAEPF**.
- **Estado** e **Cidade** — obrigatórios para PF e PJ. Definem os vencimentos estaduais e municipais das [tarefas recorrentes](/configuracoes/tarefas-recorrentes/).
- **WhatsApp da empresa (contato)**, **Telefone fixo** e **Observações internas** (visíveis só para o escritório).

### Departamentos
Marque os departamentos que atendem o cliente e, para cada um, o **responsável** — a pessoa da equipe que cuida daquele cliente naquele departamento. Os departamentos vêm de [Configurações › Departamentos](/configuracoes/departamentos/).

### Acesso ao portal
Quem, do lado do cliente, acompanha pelo portal. Pelo menos uma pessoa por departamento atendido.

- **Criar novo** — nome, e-mail e WhatsApp (opcional). Sem marcar **Definir a senha agora**, a pessoa **recebe um convite ao salvar** para criar a própria senha ([como funciona](/portal/entrar/#como-o-acesso-chega)). Marcando, você digita a senha seguindo as [regras](/escritorio/usuarios/#regras-da-senha).
- **Buscar existente** — reaproveita alguém já cadastrado em outro cliente (um sócio de duas empresas).

Cada pessoa entra com todos os departamentos atendidos marcados; clique nos departamentos para tirar ou pôr.

**Cobertura por departamento** resume, departamento a departamento:

| Aviso | Significa |
|---|---|
| **Nenhum usuário do cliente — obrigatório** | Ninguém recebe os pedidos desse departamento. Não salva. |
| **N usuário(s) — ninguém aqui recebe por WhatsApp** | Salva, mas os avisos desse departamento só vão por e-mail. |
| **N usuário(s), N com WhatsApp** | Tudo certo. |

## Tarefas recorrentes do cliente
Ao editar um cliente, o Administrador vê a aba **Tarefas recorrentes**: o que já está vinculado e desde quando, e o que falta. Marque várias, escolha os meses e gere tudo de uma vez. Vale na hora, sem precisar salvar o cadastro. [Como funciona](/configuracoes/tarefas-recorrentes/#vincular-vários-clientes-de-uma-vez).

## Editar, desativar e reativar
Clicar no nome abre o cliente para editar — inclusive um desativado, para corrigir algo antes de reativar. Em **⋯**:

- **Desativar** — o cliente sai das listas e nenhuma tarefa recorrente nova é gerada para ele. O portal dele fica **só para consulta**: quem já tinha acesso continua vendo documentos, conversas, processos e solicitações, mas não envia, não responde e não pede nada. Para tirar também a consulta, tire essa empresa do acesso da pessoa em [Acessos ao portal](/configuracoes/acessos-ao-portal/), ou desative a pessoa se ela só tem essa empresa. Se um dia reativar o cliente, dê o acesso de novo. As tarefas abertas não mudam: o Tramita diz quantas são.
  Antes de confirmar, a tela mostra o que ainda está em aberto: tarefas, guias não pagas e solicitações sem resposta. **Depois de desativar, nada mais sai para o cliente**: nenhum aviso, documento, pedido ou comentário. Se falta uma última guia, envie antes. O escritório ainda conclui ou desconsidera as tarefas que ficaram abertas. Tentar enviar algo mostra *"Cliente desativado. Reative para enviar."* O convite de quem for cadastrado no portal enquanto o cliente está desativado espera e sai quando ele for reativado.
- **Reativar** — o cliente volta a receber avisos, o portal volta a funcionar por completo e as tarefas recorrentes voltam a ser geradas **a partir do mês atual**, mesmo que a reativação seja só para enviar um documento. Os meses em que ficou desativado não são gerados.

Tirar um departamento de um cliente é recusado se ainda houver, naquele departamento, trabalho aberto, tarefa recorrente vinculada ou solicitação sem resposta. O número de clientes ativos é limitado pelo plano do escritório ([Assinatura](/configuracoes/assinatura/)).
