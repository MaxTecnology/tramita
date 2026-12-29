---
title: Acessos ao portal
description: Quem, do lado do cliente, entra no portal — por empresa e departamento —, convite por link, senha definida pelo escritório, enviar convites em lote, reenviar convite e desativar.
sidebar:
  order: 3
---

**Configurações › Acessos ao portal** (Admin e Gerente) lista as pessoas dos clientes que entram no [portal](/portal/entrar/) para acompanhar processos, enviar documentos e ver guias.

Um acesso é **uma pessoa**, não uma empresa: a mesma pessoa pode acompanhar várias empresas (um contador interno, um sócio de duas empresas). E o acesso a cada empresa é **por departamento** — quem cuida do financeiro de uma empresa pode ver só o Fiscal dela.

## A lista
Cada linha mostra o contato (nome, e-mail, WhatsApp) e as **empresas e departamentos** que ele acessa, agrupados por empresa: "ACME — Fiscal, Pessoal". **Inativo** marca quem foi desativado. Quem ainda não criou a senha aparece como:

- **Convite não enviado** — cadastrado sem convite (por exemplo, pela [importação por planilha](/escritorio/importar-clientes/));
- **Convite na fila** — está no envio em lote e ainda não recebeu;
- **Convite enviado** — recebeu o link e ainda não criou a senha (inclusive se o link venceu).

A busca encontra por pessoa, e-mail ou empresa.

## Enviar convites a quem nunca recebeu
Quando há contatos com **Convite não enviado**, o topo da lista mostra quantos são e o botão **Enviar convites**. Escolha **Todos sem convite** ou **Escolher clientes**. A tela mostra quantos contatos vão receber, quando começa e quando termina.

Um clique basta: o envio continua sozinho até o último contato. Os convites saem em **dias úteis, das 9h às 18h** (horário de Brasília; feriados nacionais e do escritório não contam), aos poucos, para o WhatsApp não bloquear o número do escritório, e até **500 por dia**. O que não coube segue no próximo dia útil. Os reenvios feitos na linha também contam nesses 500.

O andamento fica no topo desta tela:

- **Pausar** segura o envio; **Continuar** retoma de onde parou.
- **Cancelar** encerra: quem ainda não recebeu volta a aparecer como sem convite.
- Contatos cadastrados depois não entram sozinhos. Clique em **Enviar convites** de novo e eles entram no envio em andamento.
- **Não entregues** lista quem não recebeu depois de três tentativas em dias diferentes. Corrija o e-mail ou o telefone e clique em **Enviar convites** de novo, ou use **Enviar convite** na linha.

Quem já recebeu um convite não recebe de novo pelo envio em lote; para essas pessoas use **Reenviar convite** na linha. Só vale para contatos ativos que acompanham algum cliente ativo.

## Novo acesso
Em **Novo acesso**:

1. **Nome**, **E-mail** (é o login) e **WhatsApp** (opcional; recebe os avisos e o convite).
2. **Como a pessoa vai entrar**:
   - **Enviar convite** (padrão) — a pessoa recebe um link por e-mail (e por WhatsApp, se informado e se o escritório usa WhatsApp) e cria a própria senha. O link vale **48 horas**.
   - **Definir senha agora** — você digita a senha e a repassa. As [regras da senha](/escritorio/usuarios/#regras-da-senha) aparecem enquanto você digita, e **Salvar** só libera quando todas são cumpridas.
3. **Ativo** — desmarcado, a pessoa é cadastrada sem acesso. Se for por convite, ele fica **pendente** e sai quando ela for reativada.
4. **Clientes e departamentos com acesso** — escolha o cliente, depois o departamento (só aparecem os que atendem aquele cliente) e clique em **Adicionar**. Repita para cada par.

A mesma pessoa também pode ser criada direto no cadastro do cliente, na aba **Acesso ao portal** ([Clientes](/escritorio/clientes/)). Lá, sem marcar **Definir a senha agora**, ela recebe o convite quando o cliente é salvo.

## Ações
- **Editar** — muda dados, acessos ou situação. O campo **Nova senha** começa vazio: deixado assim, a senha atual é mantida. Uma senha nova encerra as sessões abertas no portal e cancela um convite pendente.
- **Reenviar convite** (em **⋯**, com **Convite enviado**) — manda um link novo; o anterior deixa de valer. Dá para reenviar de novo depois de um minuto. Com **Convite não enviado**, a mesma ação se chama **Enviar convite**.
- **Desativar** — a pessoa deixa de entrar no portal na hora. O histórico continua registrado.

Quando o escritório desativa um **cliente**, quem tem acesso a ele continua entrando, só para consultar o histórico. Para tirar também a consulta, clique em **Editar** e remova a empresa, que aparece como **(desativado)**.

Trocar o e-mail de alguém encerra as sessões e cancela links enviados ao endereço antigo; se havia convite pendente, um novo sai para o e-mail novo.

## Todo departamento precisa de alguém
Cada departamento que atende um cliente ativo precisa de **pelo menos uma pessoa ativa do cliente** com acesso a ele — é ela quem recebe os pedidos de documento e os avisos. Por isso o Tramita recusa:

- desativar ou tirar o acesso de quem é o único num departamento: *"Fulano é o único com acesso ao departamento Fiscal do cliente ACME. Adicione outro usuário antes."*;
- dar acesso a um departamento que não atende aquele cliente.

Primeiro adicione a outra pessoa, depois remova a antiga.
