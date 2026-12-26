# Erro ao carregar não pode parecer lista vazia, e débitos pequenos (2026-12-26)

> Status: **aprovado pelo Max em 2026-12-26; implementado na branch `fix/erros-de-carregamento`, em validação.** Item 2.4 do plano `2026-12-19-melhorias-pos-analise.md` e o que sobrou das revisões.

## Problema

Se a API falha, `data` fica `undefined`, a tela usa `[]` e mostra o texto de vazio ("Nenhuma guia pendente de
pagamento", "Nenhum cliente cadastrado"). Numa busca automática, 59 dos 73 arquivos com `useQuery` não tratam erro
(número aproximado). Na tela de Notificações, todos os avisos aparecem desligados. Conferido: salvar nela não apaga a
configuração, porque só os campos preenchidos são enviados.

## Comportamento

- **Falhou e não há dado em tela:** "Não foi possível carregar <o quê>." com o botão **Tentar de novo**. Nunca o texto de vazio.
- **Falhou ao atualizar e já havia dado:** o dado continua na tela (como hoje), sem bloquear o trabalho.
- **404 no detalhe:** continua "não encontrado"; outros erros viram "não foi possível carregar". Sem permissão (403) diz isso, sem botão.
- **Formulário de edição ou configuração:** não abre em branco nem com valores padrão; mostra o erro no lugar.
- **Lista de apoio (filtro, seletor):** uma linha no topo da tela ou do diálogo diz quais opções não carregaram, com nova tentativa
  (mudou na execução: uma linha só, em vez de um aviso ao lado de cada campo).
- **Números do painel:** nunca "0" quando a leitura falhou.

## Etapas (um commit cada, teste falhando primeiro)

1. **Base:** componente `LoadError` e propriedades `error`/`onRetry` no `ListTable` (já usado por 12 telas).
2. **Portal do cliente:** início, processos, documentos recebidos, enviar documentos, solicitações, perfil.
3. **Escritório, uso diário:** tarefas, detalhe da tarefa, guias, clientes, processos, quadro, OS, solicitações, painel, sino.
4. **Configurações e Master:** formulários de edição, notificações, recorrentes, usuários, feriados, assinatura, planos.
5. **Trava contra regressão:** teste que falha se um arquivo novo usar `useQuery` sem tratar erro; exceção só com motivo escrito.
6. **Débitos pequenos:**
   - a tela recarrega os dados quando o tempo real reconecta (hoje o que mudou durante a queda só aparece ao recarregar);
   - troca de papel do usuário lida sob a trava, para duas edições ao mesmo tempo não deixarem uma sessão antiga valendo;
   - teto de itens nas listas enviadas à API que ainda não têm;
   - limpeza: variável sem uso em `updateTemplate`, simulações inúteis do Backblaze em 4 testes e2e, ações antigas da CI;
   - marcar no plano de 19/12 o que já foi entregue.

Encontrado na execução e corrigido junto:

- portal: se a lista de empresas falhasse, todas as páginas pareciam vazias; agora o aviso aparece no lugar delas;
- edição do acesso ao portal: mesma leitura fora da trava (troca de e-mail);
- criar a senha pelo link enquanto alguém edita a pessoa: as travas em ordem oposta davam erro 500; agora uma espera a outra;
- com o navegador sem internet a consulta ficava em pausa, nem carregando nem com erro, e a tela parecia vazia: agora falha, avisa e
  recarrega quando a conexão volta; salvar sem internet dá erro na hora, em vez de ser enviado depois;
- perfil do escritório: sem os dados carregados não dá para salvar (apagava o telefone);
- listas dentro de uma tela aberta (protocolos, vínculos, log de geração, departamentos do usuário) não dizem que estão vazias antes de
  carregar;
- a trava dos tetos (`list-limits.test.ts`) cobre todo corpo de rota: lista nova sem teto falha no teste.

## Fora desta entrega

Migration, contrato de resposta da API, Zod 4, paginação de processos/guias/clientes, deploy condicionado à CI.

## Validação

Suítes da API e do web, e2e, e telas reais com a API falhando (claro, escuro e celular). Guia: uma nota em Dúvidas.
