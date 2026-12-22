---
title: Importar clientes por planilha
description: Cadastrar muitos clientes de uma vez pelo modelo do escritório — baixar o modelo, conferir a prévia, importar, corrigir as linhas com erro e enviar os convites do portal.
sidebar:
  order: 7.5
---

**Clientes › Importar planilha** (Admin e Gerente) cadastra muitos clientes de uma vez, na implantação ou quando o escritório recebe uma carteira nova. Cada linha da planilha vira um cliente completo: empresa, departamentos com responsável e a pessoa que acompanha pelo portal.

Nada é gravado antes de você conferir a **prévia**.

## Antes de começar
- Cadastre os **departamentos** e a **equipe** ([Implantação, passos 1 e 2](/comeco/implantacao/)). O modelo só traz departamentos que têm alguém da equipe para responder por eles; sem nenhum, **Baixar modelo** avisa e leva a Departamentos e Usuários.
- Confira as vagas do plano: a importação só é feita se **todas** as linhas prontas couberem no limite de clientes.

## Passo a passo
1. **Baixar modelo** — a planilha é gerada para o seu escritório: as colunas de responsável (uma por departamento, como "Fiscal: responsável") trazem a lista das pessoas que podem responder por ele. Use sempre o modelo mais recente: um modelo de outro escritório ou antigo é recusado.
2. **Preencha uma linha por cliente.** Obrigatórios: Código, Nome / Razão social, Tipo (PF ou PJ), CNPJ / CPF, Cidade, UF, o responsável de **ao menos um** departamento e o contato do portal (nome e e-mail). Pessoa jurídica precisa também do endereço completo (CEP, Logradouro, Número, Bairro). Pode colar os dados do seu sistema: zeros à esquerda de código, CNPJ, CPF e CEP são mantidos.
3. **Enviar planilha** (.xlsx, até 5 MB e 2.000 linhas). A prévia mostra:
   - **Prontos** — vão ser cadastrados;
   - **Ignorados (já existem)** — já há um cliente ativo com o mesmo código, CNPJ ou CPF; a linha fica de fora;
   - **Com erro** — a tabela diz a linha, a coluna e o que corrigir. **Só erros** esconde os avisos.
4. **Importar N clientes** — põe a importação na fila. A tela mostra o andamento ("120 de 300") e você pode sair dela: a importação continua.
5. No fim aparece o resumo: quantos clientes foram criados e quantas linhas ficaram com erro.

A prévia vale **24 horas**. Depois disso, envie a planilha de novo.

## Linhas com erro
**Baixar linhas com erro** gera uma planilha só com as linhas que não entraram, do jeito que você mandou, mais a coluna **Erro** dizendo o que corrigir. Corrija nessa mesma planilha e envie-a de novo em **Enviar planilha** — a coluna **Erro** é ignorada. Se os departamentos do escritório mudaram depois da importação, baixe o modelo de novo e copie as linhas para ele.

Se a importação for interrompida no meio, o que já foi criado fica; as linhas que faltaram aparecem com o erro **Importação interrompida** e entram nessa mesma planilha. O mesmo vale se a assinatura do escritório for suspensa durante a importação: as linhas que faltaram ficam com o erro **Assinatura suspensa ou cancelada**.

Depois de importar, a planilha guarda só as linhas com erro. O que entrou (ou foi ignorado porque o cliente já existe) fica só no cadastro do cliente.

Erros comuns:
- **Cidade não encontrada em SE. Parecidas: ...** — a cidade é conferida com a tabela do IBGE; use um dos nomes sugeridos.
- **Já existe um cliente com este código** — a linha é ignorada; edite o cliente pela tela de Clientes.
- **Fulano não pode ser responsável por Fiscal** — a pessoa saiu do departamento ou foi desativada depois de baixar o modelo.
- **Este e-mail é de alguém da equipe** — o contato do portal é uma pessoa do cliente, não do escritório.
- **Limite do plano atingido** — o plano encheu durante a importação; as linhas que faltaram ficam com esse erro.
- **Fórmulas não são aceitas** — digite o valor na célula, sem "=".
- **Texto acima de 500 caracteres** — cada célula aceita até 500 caracteres (Observações, até 2.000). O que passar é cortado na prévia e a linha fica com erro: resuma o texto.

O mesmo e-mail em várias linhas é **uma pessoa** com acesso a todos esses clientes (vale o nome da primeira linha). Um contato que já existe no portal ganha acesso ao cliente novo.

## Convites do portal
A importação **não envia convite**: os contatos são cadastrados sem senha e aparecem como **Convite não enviado** em [Acessos ao portal](/configuracoes/acessos-ao-portal/). Quando o escritório estiver pronto para apresentar o portal aos clientes:

- no resumo da importação, **Enviar convites** manda para os contatos dos clientes daquela importação;
- em Acessos ao portal, **Enviar convites** manda para todos que nunca receberam.

O envio sai aos poucos (um intervalo entre as pessoas, para o WhatsApp não bloquear o número do escritório) e vai até **500 convites por dia**. Passando disso, o aviso mostra quantos saíram e quantos ficaram: no dia seguinte, clique de novo em **Enviar convites** para mandar o restante. Os reenvios feitos na linha também contam nesses 500. Quem já recebeu um convite não recebe de novo pelo envio em lote — para essas pessoas use **Reenviar convite** na linha. Se o e-mail e o WhatsApp de alguém falharem, a pessoa continua como **Convite não enviado** e entra no próximo envio em lote.

## Histórico
**Importações anteriores** lista cada envio com a data, quem enviou, a situação (Prévia, Na fila, Importando, Concluída, Falhou) e os totais. Clique no arquivo para abrir a importação.
