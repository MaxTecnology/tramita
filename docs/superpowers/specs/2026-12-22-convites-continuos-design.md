# Envio contínuo de convites do portal — desenho

Data: 2026-12-22 · Situação: aprovado pelo Max em 2026-12-22

## Por que
Depois de importar centenas de clientes, o escritório precisa convidar todos para o portal. Hoje o lote
para em 500 por dia e alguém tem de lembrar de clicar de novo; ele também sai a qualquer hora. Queremos
um clique só: o sistema termina sozinho, em horário decente, e mostra o andamento.

## Objetivos
- Um clique cria um **envio**, que segue nos próximos dias até acabar.
- O escritório escolhe para quem: todos os que nunca receberam, os de uma importação, ou clientes marcados.
- Sai só em dia útil (feriados nacionais e do escritório contam), das 9h às 18h de Brasília.
- A tela mostra enviados, total, falhas e previsão de término, com pausar, continuar e cancelar.
- Quem abre um link vencido pede outro sem depender do escritório.

## Fora do escopo
- Convidar automaticamente quando surge uma guia ou pendência.
- Lembrete para quem recebeu e não criou a senha.
- Horário e intervalo configuráveis por escritório na tela.

## Abordagens
| Opção | A favor | Contra |
|---|---|---|
| **A. Envio e destinatários no Postgres, com um verificador a cada minuto (escolhida)** | Sobrevive a deploy e a queda do Redis (hoje sem persistência); dá andamento, falhas e histórico | Uma migration e duas tabelas |
| B. Jobs adiados no BullMQ para o dia seguinte | Menos código | Redis reiniciado perde o resto do envio em silêncio; andamento difícil |
| C. Manter o clique diário e só lembrar | Quase nada a fazer | Continua dependendo de alguém |

## Funcionamento
**Dados** (migration só aditiva)
- `PortalInviteRun`: escritório, quem criou, importação de origem (opcional), situação `RUNNING | PAUSED | DONE | CANCELLED`, datas. No máximo um aberto (`RUNNING` ou `PAUSED`) por escritório, garantido por índice único parcial.
- `PortalInviteRunRecipient`: envio, contato, situação `PENDING | SENT | FAILED | SKIPPED`, tentativas, data. Único por envio e contato.

**Ao clicar**: a lista de pessoas é gravada na hora. Se já houver um envio aberto, as pessoas novas entram no fim da fila dele (pausado continua pausado); quem já está na lista não se repete. Ninguém entra sem o escritório pedir: contato cadastrado depois aparece na faixa "sem convite" até alguém clicar.

**Processamento**: a cada minuto, um job curto (até 50 s) por escritório com envio `RUNNING`:
1. Fora do horário ou sem espaço no dia: não faz nada; tenta na próxima verificação.
2. Assinatura suspensa ou cancelada: não envia; volta sozinho quando regularizar.
3. Antes de cada pessoa, reconfere situação do envio, horário, teto do dia e se ela ainda precisa do convite. Quem já recebeu, criou a senha ou foi desativado vira `SKIPPED`. Isso elimina o convite duplicado.
4. Falhou no e-mail e no WhatsApp: vai para o fim da fila; na terceira falha, em dias diferentes, vira `FAILED`. Quem falha não trava os demais.
5. Sem `PENDING`: `DONE`.

Uma queda entre enviar e gravar não repete o convite: na volta, o link entregue faz a pessoa ser tratada como enviada.

**Ritmo**: 10 s entre pessoas (hoje 2 s), cerca de 1h40 para 500 (fatias de 50 s por minuto). Mais seguro para o número de WhatsApp. O teto de 500 por dia continua, com os reenvios individuais contando e nunca sendo barrados.

## Telas
Acessos ao portal, com envio aberto:
```
Enviando convites                                [Pausar] [Cancelar]
620 de 2.000 enviados · 4 não entregues · termina por volta de qui, 07/01
Próximos convites saem amanhã às 9h.
```
- A faixa atual "N contatos sem convite" conta quem não está num envio aberto e abre a escolha: **Todos** ou **Escolher clientes** (busca e marcação). A confirmação diz quantos são e quando começa e termina.
- No resumo da importação, "Enviar convites" cria o envio daquela importação, ou acrescenta os contatos ao que está aberto, e leva para o andamento.
- No fim: "1.988 enviados, 12 não entregues", com a lista dos não entregues para corrigir o contato.

**Link vencido**: a página já tem "Pedir um novo link", mas ela exige digitar o e-mail. Passa a ter um botão que manda um link novo direto para o e-mail cadastrado, sem mostrar qual é. Só funciona se o link era o último convite da pessoa e ela está ativa e sem senha. Nos demais casos fica o caminho atual, com a mesma resposta na tela. Limites: 1 por minuto por pessoa e o limite por IP que já existe. Sai apenas por e-mail. Conta no teto do dia como um reenvio individual, mas nunca é barrado por ele. A mensagem do convite deixa de dizer só "peça um novo ao escritório".

## API (ORG_ADMIN e ORG_MANAGER)
- `POST /client-users/invites/runs` `{ importId? , clientIds? }`: cria (201) ou acrescenta ao aberto (200); responde quantos entraram.
- `GET /client-users/invites/runs/current`: andamento e previsão (ou o último encerrado).
- `POST /client-users/invites/runs/:id/pause`, `/resume` e `/cancel`.
- `POST /auth/password/token/renew` `{ token }` (pública): sempre a mesma resposta.
- `POST /client-users/invites/send-pending` continua por uma versão, criando um envio, para abas antigas durante o deploy; depois sai.

## Testes que provam
- 1.200 pessoas com teto de 500 terminam em três dias úteis, sem novo clique.
- Sexta às 18h, a véspera e o dia de feriado do escritório: nada sai fora da janela.
- Duas execuções ao mesmo tempo e queda no meio: ninguém recebe duas vezes.
- Reenvio individual durante o envio: a pessoa é pulada.
- Segundo clique com envio aberto: acrescenta só os novos, no fim; dois cliques simultâneos criam um envio só.
- Pausar, continuar, cancelar e assinatura suspensa no meio.
- Um escritório não vê nem altera o envio de outro.
- Renovação com link válido, usado, trocado ou inventado: mesma resposta, e só o caso legítimo envia.
- e2e: criar, ver o andamento e pausar.

## Decisões minhas, para conferir
Janela das 9h às 18h; 10 s entre pessoas; três tentativas; um envio aberto por escritório, e novo clique acrescenta pessoas a ele.
