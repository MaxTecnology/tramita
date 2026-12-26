# Controle de envio: e-mail como principal, WhatsApp só no pontual

**Situação:** aguardando aprovação do Max. **Base:** `feat/token-whatsapp-cifrado` (ainda não publicada).

## Por quê
Um escritório com 350 clientes não pode ter o número bloqueado por causa dos avisos. O WhatsApp proíbe envio em massa
e não publica um volume seguro, então o caminho é mandar pouco. Limitar reduz o risco, não elimina.

## Regra
1. **Todo aviso ao cliente vai por e-mail** e aparece no portal.
2. **WhatsApp é um reforço**, só para aviso individual da lista abaixo, dentro do limite do dia.
3. **O que nasce em massa nunca vai por WhatsApp**, nem com chave ligada.

| Aviso ao cliente | E-mail | WhatsApp |
|---|---|---|
| Tarefa avulsa ou OS criada | sim | **permitido, ligado** |
| Documento rejeitado | sim | **permitido, ligado** |
| Pedido de aprovação | sim | **permitido, ligado** |
| Solicitação precisa de mais informação | sim | **permitido, ligado** |
| Protocolo criado (guia ou documento entregue) | sim | permitido, **desligado** |
| Comentários, tarefa concluída, com impedimento, solicitação aprovada, rejeitada ou cancelada | sim | não |
| Tarefa movida, inclusive "avisar cliente" da coluna | sim | não |
| Recorrentes criadas ou atualizadas | sim | **nunca (massa)** |
| Convite do portal em lote | sim | **nunca (massa)** |
| Convite do portal individual | sim | permitido, conta no limite |
| Avisos à equipe (resumo de prazos etc.) | sim | não |

Hoje "Tarefa criada" vem desligada: passa a ligada para tarefa avulsa e OS.

## Limites do WhatsApp (valores iniciais, por variável de ambiente)
- 30 mensagens por dia por escritório; 2 por dia por pessoa.
- Uma por vez por escritório, com intervalo variável de 45 a 120 s.
- Dias úteis, das 8h às 18h (Brasília). Fora disso, espera o próximo horário, até as 24 h em que o aviso vence.
- Passou do limite: não envia. O e-mail já saiu, e o histórico diz "Não enviado: limite diário do WhatsApp".
- 3 recusas seguidas do provedor: o WhatsApp do escritório pausa, os administradores recebem um e-mail e religam na tela.
- O teste da tela de Notificações não espera o intervalo, mas conta no limite.

## Entregas
### 1. Parar o envio em massa (primeiro, é o que evita o bloqueio)
- [ ] Lista única dos avisos que podem usar WhatsApp, aplicada no worker, em recorrentes, na coluna "avisar cliente" e nos convites.
- [ ] Escolha do WhatsApp separada por aviso (migration aditiva); escritórios atuais recebem os padrões da tabela.
- [ ] E-mail deixa de poder ser desligado para o cliente: com o WhatsApp limitado, desligá-lo faria avisos sumirem.
- [ ] Opção de WhatsApp sai dos modelos de recorrente (tela e planilha de importação; planilha antiga continua aceita).
- [ ] Tela de Notificações com uma coluna por canal.

### 2. Ritmo, limite e pausa
- [ ] Vaga de envio por escritório no banco, para valer mesmo com mais de um worker. O e-mail não espera o WhatsApp.
- [ ] Limite diário por escritório e por pessoa, horário comercial, pausa automática e aviso aos administradores.
- [ ] Tela mostra "12 de 30 hoje" e o estado pausado.
- [ ] Quatro detalhes da cifragem do token em `docs/tech-debt.md`.

### 3. E-mail à altura de canal principal
- [ ] Avisos comuns para a mesma pessoa em 10 minutos viram um e-mail só. Os quatro ligados no WhatsApp saem na hora.
- [ ] E-mail devolvido ou marcado como spam (webhook do Resend) aparece no cadastro do usuário do portal: hoje ninguém fica sabendo.

Cada entrega: testes antes, SPEC, catálogo da API, guia em `apps/docs`, e2e, capturas da tela e resumo em `docs/novidades/`.

## Riscos
- O número do escritório também é usado por pessoas e por outros robôs do MaximizeBot: o Tramita só controla o que ele envia.
- Todos os escritórios dividem um remetente de e-mail: conferir o limite do plano do Resend antes da entrega 1.

## Decisões do Max
1. "Tarefa enviada" é a tarefa avulsa/OS criada (como está na tabela) ou a guia/documento entregue (protocolo)?
2. Limite de 30 por dia por escritório.
