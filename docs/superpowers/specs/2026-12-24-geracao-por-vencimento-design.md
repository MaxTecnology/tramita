# Geração de recorrentes por mês de vencimento — desenho

Data: 2026-12-24. **(Max)** = decidido por ele na conversa. **(proposta)** = escolha minha, para ele aprovar ou mudar.

## Por que

A TechBR está implantando e é quem vai usar primeiro. Hoje:

- Cada recorrência tem o próprio dia de geração, e o cron só gera **naquele dia exato**. Cliente vinculado depois, ou
  worker parado o dia todo → o ciclo não nasce e não aparece como falha (reproduzido em teste em 2026-12-24).
- Cliente desativado continua gerando tarefa (reproduzido em teste).
- Vincular é um cliente por vez, uma tarefa por vez. Não há vínculo nem geração a partir do cadastro do cliente.
- A trava contra duplicar é `(modelo, cliente, competência)`: mudar "Refere-se a" muda a competência do mesmo
  vencimento e cria uma segunda tarefa (reproduzido em teste em 2026-12-24).
- Regenerar apaga a tarefa **antes** de criar a nova. Se a criação falha (ex.: departamento deixou de atender o
  cliente), o cliente fica sem tarefa nenhuma (reproduzido em teste).
- Recorrente excluída não pode mais ser gerada, nem à mão: responde "já existe" (reproduzido em teste).
- Regenerar só alcança tarefa sem movimentação, e o aviso de documento pendente, que sai ao gerar, já conta como
  movimentação. Para o resto não há caminho: vencimento e meta da recorrente são travados na tela.

## Objetivos

1. Um dia de geração para o escritório; tudo guiado pelo **mês de vencimento** (Max).
2. Nenhuma tarefa devida deixa de nascer em silêncio, e nenhuma nasce duas vezes.
3. Vincular e gerar em lote pelo cliente, pela recorrência e no geral (Max).
4. Corrigir o que já foi gerado sem nunca apagar histórico (Max).

Fora do escopo: novas periodicidades, grupos de obrigações por regime, processo recorrente, vínculo pela planilha e
cobrança em dias configuráveis. Entram depois, sobre esta base.

## Revisão de 2026-12-24 (pedida pelo Max)

Pontos que faltavam e entraram nas seções abaixo, todos **(proposta)**: dispensar e gerar de novo o que foi excluído;
mês desmarcado não volta sozinho; trocar periodicidade; aviso ao abrir meses pela configuração; recorrência reativada;
escritório suspenso; regenerar numa transação só; "tarefa criada" também agrupada; horário e ritmo dos avisos; ajuste
sem efeito colateral; planilha já baixada; aviso do que ficou sem gerar na virada; lotes na trilha de auditoria.

## 1. Regra geral

- Configuração do escritório: **"Todo dia [20], gerar as tarefas que vencem no mês seguinte"** (Max). Dia de 1 a 28
  (proposta: evita mês curto). Padrão 20.
- No modelo saem "Criar a tarefa no dia" e o mês de criação. Entra a exceção **"Gerar com mais antecedência"**: 0 a 6
  meses além da regra geral (Max: a exceção; proposta: o limite).
- "Mês de vencimento" é o do vencimento **antes** de antecipar/adiar por fim de semana. O dia 31/01 adiado para
  01/02 continua sendo janeiro.
- Semanal: cada semana pertence ao mês em que o vencimento dela cai.
- Competência continua calculada e mostrada; não decide mais nada na geração. O portal ("Enviar documentos") e a
  conferência do robô continuam por competência.
- Mudar o dia do escritório, a antecedência ou a periodicidade pode abrir meses na hora. A tela diz quais e quantas
  tarefas nascem na próxima conferência, antes de salvar.
- Trocar a periodicidade vale a partir do primeiro mês ainda não aberto. O que já foi gerado fica como está.

## 2. Início do controle

Cada vínculo guarda **a partir de qual mês de vencimento** o sistema responde por ele.

- Ao vincular, a tela pergunta quais meses gerar, com o **atual e o próximo já marcados** (Max). O primeiro marcado é
  o início do controle. Trimestral e anual mostram os próximos vencimentos reais, não meses vazios.
- Mês já aberto que ficou desmarcado depois do início é gravado como **dispensado**: a conferência não o gera, e dá
  para gerar depois.
- Mês em que a tarefa já nasceria vencida aparece assinalado antes de confirmar.
- Vínculo desligado e religado, cliente reativado ou recorrência reativada: recomeça no mês atual, sem cobrar o período parado (Max).

## 3. Conferência diária

Todo dia, às 6h, para cada escritório: meses abertos × vínculos ativos de clientes ativos e modelos ativos, a partir do
início do controle. O que faltar é gerado.

- Um mês fica aberto a partir do dia da regra geral (mais a antecedência do modelo) e sai da conferência quando
  termina. Mês encerrado só por ação de pessoa (proposta).
- **O que já existiu não volta sozinho**: excluir a tarefa deixa a ocorrência dispensada; desconsiderar mantém o
  registro. Só uma pessoa gera de novo a excluída ou dispensada, pela prévia.
- Escritório suspenso, cancelado ou com a carência vencida não gera. Ao voltar, a conferência cobre os meses abertos.
- Falha entra em "Gerações que falharam" e é tentada de novo no dia seguinte. O aviso ao admin sai uma vez por falha,
  não todo dia. Falha de mês encerrado fica na lista até alguém gerar ou dispensar.
- Uma ocorrência = `(modelo, cliente, período de vencimento)`, única **no banco**. A competência sai da chave. O período
  é texto: `2027-02` no mês, `2027-W05` na semana. Uma data não serve: 01/02/2027 é segunda-feira, e a semana e o mês
  teriam a mesma chave.

## 4. Três lugares para gerar (Max)

| Lugar | Escolhe | Alcance |
|---|---|---|
| Cadastro do cliente, aba nova "Tarefas recorrentes" | recorrências e meses | só aquele cliente |
| Tela da recorrência | clientes (vários de uma vez) e meses | só aquela recorrência |
| Geração manual | mês | todas as recorrências ativas |

- Toda geração mostra a **prévia**: a criar, já existem, com problema (e qual), já nasceriam vencidas.
- Na lista de clientes a vincular, busca, filtro por estado/cidade e "selecionar todos". Quem o departamento não atende
  aparece com o motivo e não é marcado.
- Lote roda no worker, com progresso na tela e retomada se o worker reiniciar (centenas de tarefas não cabem numa
  requisição). Repetir o mesmo lote não duplica.
- Meses aceitos: de 12 atrás a 12 à frente. Cada lote fica na trilha com quem pediu, meses e resultado.

## 5. Limpar, ajustar, desconsiderar

O admin mudou o modelo e quer refletir no que já foi gerado. Na tela da recorrência ("Atualizar tarefas geradas"),
escolhe mês e clientes; a mesma ação existe dentro da tarefa, para uma só. A prévia separa três grupos:

**A. Sem movimentação → limpar e gerar de novo.** Apaga e recria com o modelo atual **na mesma transação**: se a nova
não puder nascer, a antiga fica. Cópia na trilha (`task.regenerated`), como hoje.

**B. Com movimentação → nunca apagada** (Max). Movimentação é a regra única `isTaskPristine`: mensagem, cobrança ou
aviso enviado, documento, anexo, entrega, protocolo, aprovação ou qualquer ação de pessoa. A prévia diz o que cada uma
tem. O admin escolhe, para todas ou por cliente:

1. **Ajustar a tarefa atual** (proposta, recomendada). Mantém conversa e documentos. Atualiza vencimento, meta,
   competência, instruções, prioridade e título; acrescenta documentos novos. Mostra "antes → depois" e grava no
   histórico e na trilha (`task.adjusted`).
   - Documento que saiu do modelo só é retirado da tarefa se ninguém mexeu nele.
   - Título, instruções e prioridade editados à mão nela ficam como estão.
   - Não troca departamento nem responsável.
   - Ajustar nunca conclui a tarefa sozinho (ex.: saiu o último documento pendente) nem dispara o aviso de
     impedimento. Documento novo muda o status para "Com impedimento" sem avisar.
   - O cliente só é avisado se o admin marcar "Avisar os clientes sobre a mudança"; vem desmarcado. Marcado, sai mesmo
     com o aviso "Tarefa criada" desligado, pelos canais do escritório e da recorrência (Max, 2026-12-24).
2. **Desconsiderar e gerar outra** (Max). Exige motivo, um para o lote. A antiga fica com todo o histórico e as duas
   ficam ligadas, uma apontando para a outra. A tela avisa que documento já enviado fica na antiga e será pedido de
   novo.
3. **Deixar como está.**

**C. Concluída ou desconsiderada → não muda.** Aparece só na contagem.

Regras de segurança:
- Movimentação é conferida de novo **na hora de executar**, com a tarefa travada. Se o cliente mandou algo entre a
  prévia e a confirmação, a tarefa passa para o grupo B, não é apagada e aparece no resultado.
- Desconsiderar a antiga e criar a nova acontecem na mesma transação: ou as duas, ou nenhuma.
- Só uma ativa por ocorrência. Reconsiderar uma tarefa que já foi substituída é recusado, com link para a nova.
- Só o administrador.
- Tarefa de antes do registro do modelo com texto diferente dele: "possível edição à mão", não é apagada.

## 6. Cobrança de documentos (Max: uma mensagem só)

- As tarefas do mesmo cliente que nascem **no mesmo lote** geram um aviso só, com a lista: tarefa → documentos → prazo.
  Hoje são até dois avisos por tarefa: documento pendente e, se o escritório ligou, "tarefa criada". Os dois entram no
  mesmo aviso.
- Cada pessoa do cliente recebe só o que é dos departamentos dela.
- O registro do envio vale para **cada** tarefa da lista: prova do que foi cobrado e conta como movimentação.
- Evento e texto novos, editáveis em Mensagens. Quem personalizou o texto de documento pendente precisa rever o novo.
- As chaves ficam como hoje: pedido de documento segue as do escritório; "tarefa criada" segue as do escritório e as da
  recorrência. (A versão anterior deste desenho aplicava as da recorrência aos dois e calaria e-mails que hoje saem.)
- A lista é montada na hora do envio: tarefa excluída, desconsiderada ou concluída até lá não entra.
- A tarefa nasce com o aviso marcado como devido, na mesma transação. Worker que cai no meio não perde o aviso.
- Avisos da conferência das 6h saem a partir das **8h**, espaçados (1 cliente a cada 5 segundos por escritório), para
  não disparar centenas de WhatsApp de madrugada e de uma vez. Lote pedido por pessoa sai na hora, com o mesmo espaço.
- WhatsApp sem confirmação do provedor continua sem reenvio (decisão de 2026-12-22).

## 7. Cliente desativado

Não gera em nenhum caminho (diário, manual, em lote). As tarefas abertas dele não mudam. Ao desativar, a tela informa
quantas ficaram abertas (proposta).

## Dados existentes na virada

- Só migrations aditivas; as colunas antigas saem numa entrega seguinte.
- Escritórios existentes entram com dia 20. Modelo criado com mais de 1 mês de antecedência mantém a diferença em
  "Gerar com mais antecedência".
- **Nada é gerado sozinho por causa do deploy** (proposta): os vínculos existentes começam no primeiro mês aberto
  **depois** dele. O que faltar nos meses atual e já abertos aparece em destaque no painel do admin e na Geração
  manual, até gerar ou dispensar: a tarefa que nasceria pelo dia antigo não pode sumir em silêncio.
- Planilha já baixada continua aceita: as duas colunas de criação são lidas só para a antecedência, com aviso. O modelo
  novo sai sem elas, com "Gerar com mais antecedência".
- Registros de geração existentes ganham o período pelo **vencimento da tarefa** (corrigindo fim de semana), e não pelo
  "Refere-se a" atual, que pode ter mudado. Se houver duas tarefas para o mesmo período, as duas
  ficam, uma é marcada como a da ocorrência e a outra aparece para conferência. Nenhuma tarefa é apagada pela migration.

## Casos que precisam de teste

Worker parado no dia 20 · dois workers ao mesmo tempo · vínculo depois do dia 20 · mudança de "Refere-se a" sem
duplicar · mudança de dia que cruza o mês pelo fim de semana · semanal na virada do mês · excluída/desconsiderada não
volta · cliente desativado e reativado · mês desmarcado
não volta · excluída gerada de novo por pessoa · troca de periodicidade · escritório suspenso · regenerar que falha
mantém a antiga · worker cai entre tarefa e aviso · planilha antiga · movimentação entre prévia e execução · falha no meio de desconsiderar + gerar ·
lote interrompido e retomado · isolamento entre escritórios · aviso agrupado respeitando departamentos.

## Entregas (cada uma testada, revisada e com merge aprovado pelo Max)

1. **Geração sem falha:** regra geral, início do controle, conferência diária, ocorrência única, cliente desativado.
2. **Vincular e gerar em lote:** cliente, recorrência e geral, com prévia, execução no worker e a cobrança agrupada.
3. **Atualizar tarefas geradas:** limpar, ajustar, desconsiderar e gerar outra.

As três estão em produção desde 2026-12-24.

A cobrança agrupada sobe junto ou antes da virada para o dia único, para nenhum cliente receber várias mensagens de uma
vez: **1 e 2 vão para produção juntas** (proposta).
