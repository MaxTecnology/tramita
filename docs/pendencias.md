# Pendências que não são código

Atualizado em 2026-12-30. Defeito e melhoria técnica ficam em `docs/tech-debt.md`. Ao resolver um item, apagar a linha.

## Segurança e operação (Max)

- [ ] Trocar a chave de teste (sandbox) do Asaas e colocar o valor entre aspas no `.env`: hoje os avisos do `docker compose` a mostram.
- [ ] Trocar o segredo do webhook do Asaas e conferir que ele chega pelo cabeçalho.
- [ ] Conferir se a `ENCRYPTION_KEY` de produção está no gerenciador de senhas. Sem ela, os tokens de WhatsApp precisam ser cadastrados de novo.
- [ ] Trocar a senha do usuário Master de produção.
- [ ] Ligar a persistência do Redis no Dokploy (`docs/OPERACAO.md` §5).
- [ ] Confirmar que o bucket dos backups é privado e ligar Object Lock/versionamento.
- [ ] Repetir o teste de restauração do backup uma vez por mês (`docs/OPERACAO.md` §4).
- [ ] Criar um monitor externo em `/health/ready`.

## Aplicativo do cliente (espera o CNPJ)

O desenvolvimento está pronto; falta a etapa 7 de `docs/superpowers/plans/2026-12-27-aplicativo-cliente.md`. Contas: `docs/CONTAS-APLICATIVO.md`.

- [ ] Abrir o CNPJ novo e pedir o D-U-N-S.
- [ ] Criar as contas da Apple e do Google Play como empresa.
- [ ] Criar as contas do Expo e do Firebase. O `EXPO_ACCESS_TOKEN` vai direto no Dokploy, só no worker.
- [ ] Escrever e publicar a política de privacidade.
- [ ] Atualizar o iPhone 8 e testar em aparelho (roteiros em `docs/tech-debt.md`).
- [ ] Confirmar o identificador `br.com.autohubs.tramita` antes do primeiro envio: depois não muda.

## Com os escritórios

- [ ] Enviar o logo de cada escritório em Configurações › Logo do escritório.
- [ ] Conferir o primeiro lembrete de véspera quando sair a primeira guia com vencimento.

## Troca de plano

- [ ] Conferir no Asaas se a antecedência de emissão das cobranças é a padrão, de 40 dias (`docs/tech-debt.md`).
- [ ] Confirmar que o e-mail do usuário Master em produção é uma caixa lida: é para lá que vai o aviso de troca de plano.

## Decisões à espera do Max

- O cliente deve ver, nos Anexos do portal, o nome de quem conferiu o documento?
- Só a própria pessoa cria a senha do portal, pelo convite? (recomendado; ver "Login" em `docs/tech-debt.md`)

## Adiado de propósito

- Controle de envio por WhatsApp: antes de entrar um escritório com muitos clientes.
- Deploy sem interrupção: depois que o escritório piloto terminar a implantação.
- CI no GitHub: só pelo botão, quando fizer falta. Antes de cada merge vale o `pnpm ci:local`.
- Trilha de auditoria (entrega 2), Zod 4 e novas periodicidades.
