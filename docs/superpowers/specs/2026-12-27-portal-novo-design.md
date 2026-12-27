# Portal do cliente no padrão do aplicativo

**Estado:** desenho aprovado pelo Max em 2026-12-27; programado na branch `feat/aplicativo-cliente`.
**Desenho:** Claude Design "Tramita: aplicativo do cliente", página "Portal do cliente".

## Objetivo

Reorganizar o portal para o cliente ver primeiro o que precisa fazer, com os mesmos nomes e a mesma ordem
do aplicativo. É mudança de organização e visual: **nenhum recurso, rota ou link existente pode sumir**.

## Regra de aceite

Cada linha das tabelas abaixo tem que funcionar no portal novo e ter teste (unitário ou e2e) antes de subir.

### Endereços

| Endereço | Hoje | No portal novo |
|---|---|---|
| `/portal` | vai para `/portal/home` | igual |
| `/portal/home` | Início com contadores | Início com lista por vencimento |
| `/portal/documents` (`?situacao=a-pagar`, `?situacao=pagos`) | Documentos recebidos | Documentos; os filtros por endereço continuam |
| `/portal/documents/:id` | Detalhe (registra "Visualizado") | igual |
| `/portal/send` (`?competence=AAAA-MM`, `&task=id`) | Enviar documentos; abre o mês e a conversa | igual: usado em e-mails e avisos |
| `/portal/board` | Processos | igual, filtrado pela empresa escolhida |
| `/portal/board/:boardId` (`?task=id`) | Andamento; abre a tarefa | igual: usado em e-mails e avisos |
| `/portal/requests` (`?request=id`) | Solicitações; abre a solicitação | igual: usado em avisos |
| `/portal/notifications` | Notificações | igual |
| `/portal/profile` | Perfil | igual |
| `/portal/tasks`, `/portal/protocols` | redirecionam para `/portal/documents` | igual |
| `/portal/conversations` (`?task=id`, `?request=id`) | não existe | **novo** |
| `/portal/more` | não existe | **novo**: no celular, o que não cabe na barra de baixo |

As 24 rotas `/portal/*` do catálogo da API, `/boards`,
comentários e notificações continuam com o mesmo contrato. Só entram campos ou rotas novas.

### Recursos

| Tela | O que o cliente faz hoje |
|---|---|
| Geral | trocar de empresa (lembrada no aparelho); aviso de outra empresa troca para ela; sino em tempo real com as 10 últimas; som ligado ou desligado; avisos do navegador; tema claro, escuro e automático; alterar senha; sair |
| Início | guias a pagar e vencidas; documentos a enviar; processos em andamento; mensagens não lidas (abre a mais antiga); aprovações pendentes; vencendo na semana |
| Documentos | busca; competência; departamento; a pagar e pagos; estados Pago, Vencida, A pagar, Visto e Não visto; "Documento atualizado em" |
| Documento | vencimento, competência, valor, recado e protocolo; abrir ou baixar; marcar como pago com valor e comprovante opcional; desfazer pagamento com confirmação; histórico |
| Enviar | escolher mês, com pendentes; aviso de documento pedido em processo; enviar; enviar outro após recusa, com motivo; "Nada a enviar" e desfazer; abrir, trocar e remover com confirmação; bloqueio quando o escritório já confere; tarefa encerrada pelo escritório; conversa por tarefa com não lidas |
| Aprovação | abrir arquivo; aprovar; pedir ajuste com texto; decisão já tomada; tarefa encerrada |
| Processos | etapa atual, progresso, prazo e atraso; colunas; busca por título; situação, prioridade e prazo da tarefa; atualização em tempo real |
| Tarefa do processo | descrição, prazo e competência; Comentários; Documentos (mesmas ações de Enviar, mais os entregues pelo escritório); Anexos; Histórico |
| Conversas | escrever; excluir a própria mensagem; abrir marca como lida |
| Solicitações | serviço ou pedido livre; competência quando o serviço exige; título, descrição e departamento; vários arquivos; anexar depois; cancelar com confirmação; motivo da recusa ou do cancelamento; ver processo; comentários |
| Notificações | todas, não lidas e lidas; tipo, período e busca; marcar uma como lida ou não lida; marcar todas; carregar mais |
| Perfil | nome e telefone; e-mail só leitura; senha com regras; aparência |
| Estados | carregando, vazio e erro com "tentar de novo" em cada tela |

## O que é novo

1. **Início em lista única:** guias, documentos a enviar, recusados e aprovações por vencimento. Hoje a API
   devolve contadores e só o que vence na semana: precisa de uma lista (campo novo, sem tirar os atuais).
2. **Conversas:** reúne tarefas, processos e solicitações. Precisa de rota nova, com o mesmo controle de
   empresa e departamento; mensagem interna do escritório nunca aparece.
3. **Logo do escritório:** envio nas configurações e exibição no portal; sem logo, aparece o nome.
4. **"Pedir guia atualizada":** abre a conversa da tarefa da guia. Aprovado pelo Max em 2026-12-27.

## Corrigir junto

- Processos mistura as empresas de quem acompanha mais de uma (`docs/tech-debt.md`).

## Fora desta entrega

Aplicativo, push e "Minhas contabilidades". No aplicativo valem os mesmos recursos desta lista.

## Entrega

Plano por etapas depois da aprovação do desenho. Ao final: testes, e2e nas duas larguras, telas reais nos
dois temas, guia em `apps/docs` e resumo em `docs/novidades/` para a TechBR.
