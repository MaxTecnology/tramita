---
title: Tarefas recorrentes
description: As obrigações que o Tramita gera sozinho para cada cliente — periodicidade, vencimento e meta, fim de semana e feriado, abrangência por estado ou cidade, documentos, avisos, vínculos e geração.
sidebar:
  order: 4
---

**Configurações › Tarefas recorrentes** (Admin) cadastra as obrigações do escritório — folha, DAS, ICMS, DCTFWeb — para o Tramita **gerar a tarefa sozinho para cada cliente vinculado**, no mês, trimestre ou ano. Cada tarefa recorrente é um modelo; as tarefas geradas aparecem em [Tarefas](/escritorio/tarefas/).

## Quando as tarefas são geradas
No topo da tela fica a regra do escritório: **Todo dia 20, gerar as tarefas que vencem no mês seguinte**. Vale para todas as recorrências. Escolha o dia, de 1 a 28. Antes de salvar, o Tramita diz se a mudança abre algum mês agora e quantas tarefas nascem por causa dela.

A partir desse dia, o Tramita **confere toda manhã, às 6h**, e gera o que faltar, até o mês de vencimento terminar. Se uma geração falhar, ele tenta de novo no dia seguinte.

O que conta é o **mês do vencimento**. Exemplo com o dia 20: em 20 de janeiro nascem as tarefas que vencem em fevereiro, mesmo as que se referem a janeiro.

## Identificação
**Título** (ex.: Folha de pagamento), **Departamento**, **Prioridade** e **Instruções para a equipe** (ex.: "conferir horas extras e faltas antes de fechar a folha"), que aparecem na descrição de cada tarefa gerada. Para cadastrar muitas de uma vez, use a [importação por planilha](/escritorio/importar-tarefas-e-os/).

## Periodicidade e datas
- **Periodicidade** — **Mensal**, **Trimestral** (escolha os meses: Jan/Abr/Jul/Out, Fev/Mai/Ago/Nov ou Mar/Jun/Set/Dez), **Anual** ou **Semanal** (uma tarefa por semana, sem prévia mensal).
- **Vence todo dia** — o dia do vencimento legal. Na anual, escolha também o mês em **No mês**; na trimestral, em **Nos meses**; na semanal, o campo é **Vence toda** (o dia da semana).
- **Refere-se a (competência)** — **Mesmo mês**, **Mês anterior**, 2 ou 3 meses antes. Ex.: a folha de outubro vence em novembro → "Mês anterior". A semanal não tem competência.
- **Meta interna** — dias em relação ao vencimento. Negativo = antes: **-2** = dois dias antes.
- **Se o vencimento cair no fim de semana** e **Se a meta cair no fim de semana** — **Manter**, **Antecipar** (para o dia útil anterior) ou **Adiar** (para o próximo). Os [feriados](/configuracoes/feriados/) contam como dia não útil.
- **Gerar com mais antecedência** — de 1 a 6 meses a mais que a regra do escritório, só para o que precisa nascer antes (ex.: uma obrigação anual).

**Próximas gerações** mostra, enquanto você preenche, as próximas datas: **Criada**, **Meta** e **Vence**.

Trocar a **periodicidade** de uma recorrência em uso vale a partir do primeiro mês que ainda não foi aberto. O que já foi gerado fica como está, e mês que já tem tarefa não recebe outra na periodicidade nova. O Tramita diz o mês antes de salvar.

## Abrangência do vencimento
Nem toda obrigação vence no mesmo dia para todo mundo:

- **Federal** — mesma data para todos os clientes.
- **Estadual** — a data acima é a padrão; cadastre as **UFs** que vencem em outro dia (e, se quiser, com outra regra de fim de semana). Vale o estado do cadastro do cliente.
- **Municipal** — o mesmo, por **cidade**.

Com **Só para os locais listados**, cliente de outro estado (ou cidade) **não recebe** a tarefa. Se já estiver vinculado, ela aparece no Dashboard como **não gerada**, com o motivo. Trocar a abrangência apaga as datas por estado/cidade já cadastradas (o Tramita pede confirmação).

Por isso o cadastro do cliente exige **estado e cidade** ([Clientes](/escritorio/clientes/#empresa)).

## Documentos
O que o cliente envia e o que o escritório entrega em cada período:

- **A cobrar do cliente** (ex.: Ponto do mês) — vira pedido no portal a cada geração.
- **A entregar ao cliente** (ex.: Holerites, Guia FGTS). Em cada entrega: **Guia de pagamento** (o cliente marca como paga no portal) e **Robô de leitura** (quando o robô ler esse tipo de documento, sugere esta entrega — veja [Leitura de documentos](/escritorio/leitura-de-documentos/)).

## Comportamento
- **O cliente pode ver esta tarefa** — aparece no portal com os documentos e a conversa.
- **Concluir automaticamente** — quando todos os documentos forem resolvidos e entregues.
- **Avisar o cliente por WhatsApp** / **por e-mail** — valem para o aviso de tarefa criada ou atualizada, respeitando as [notificações](/configuracoes/notificacoes/) do escritório. Pedido de documento, conclusão, comentário e os demais avisos seguem só as notificações do escritório.
- **Template ativo** — desligado, para de gerar tarefas novas; as existentes continuam.

## Vínculos e geração
Em cada tarefa recorrente, **Vínculos e geração** mostra os clientes que a recebem e a situação de cada um no **mês de vencimento** escolhido: **Gerado**, **Pendente**, **Falhou** ou **Dispensado**.

### Vincular vários clientes de uma vez
Em **Vincular clientes**, busque pelo nome, filtre por estado e cidade ou use **Selecionar todos**. Quem o departamento não atende, ou está fora dos locais da recorrência, aparece com o motivo e não pode ser marcado.

**Vincular e gerar** abre a escolha dos meses:

1. O mês atual e o próximo já vêm marcados. Trimestral e anual mostram os próximos vencimentos de verdade.
2. A prévia mostra quantas tarefas serão criadas, quantas **já nascem vencidas** e quem não pode receber.
3. Confirme. A geração roda sozinha: você pode sair da tela e voltar para ver o resultado.

O primeiro mês marcado é onde começa o controle automático daquele cliente. Mês já aberto que ficar desmarcado é **dispensado**: o Tramita não gera sozinho, e você pode gerar depois. Sem nenhum mês marcado, o cliente só fica vinculado, e a geração começa no próximo mês a abrir.

O mesmo dá para fazer pelo **cadastro do cliente**, na aba **Tarefas recorrentes**: marque várias recorrências e gere tudo de uma vez.

### Desvincular e conferir a geração
**Desvincular** tira o cliente da recorrência: as próximas tarefas não nascem, e as já geradas continuam. **Log de geração** mostra o que foi gerado e o que falhou.

### Gerar e dispensar
- **Gerar selecionados** — cria a tarefa dos clientes marcados que ainda não a têm. Repetir não duplica.
- **Dispensar** — para uma falha ou um mês que não deve ser gerado. Sai da lista, e dá para gerar depois.

Tarefa que foi **excluída** não volta sozinha. Para criar de novo, gere o mês e marque **Gerar também** as que foram dispensadas ou excluídas.

### Atualizar tarefas já geradas
Mudou o vencimento, os documentos ou o texto da recorrência? As próximas tarefas já nascem certas. Para levar a mudança às que **já foram geradas**, use **Atualizar tarefas geradas** (só o Admin). Sem nenhum cliente marcado, vale para todos.

1. Escolha os meses de vencimento. A prévia compara cada tarefa com a recorrência e mostra o que muda.
2. **Sem movimentação** (ninguém comentou, enviou documento, moveu ou editou): a tarefa é apagada e gerada de novo.
3. **Com movimentação**: nunca é apagada. Escolha para todas, ou para cada uma:
   - **Ajustar a própria tarefa** (recomendado): muda datas, textos e documentos pedidos, e mantém a conversa e os arquivos. O que alguém editou à mão fica como está.
   - **Desconsiderar e gerar outra**: a antiga fica guardada com o histórico e o motivo (obrigatório), e uma nova entra no lugar. Documento já enviado fica na tarefa antiga e será pedido de novo.
   - **Deixar como está**.
4. **Avisar os clientes sobre a mudança** vem desmarcado. Marcado, cada cliente recebe uma mensagem só. Vai pelo WhatsApp e pelo e-mail que estiverem ligados em Notificações e na recorrência, mesmo com o aviso **Tarefa criada** desligado. Se ninguém puder receber, a tela avisa. O texto é o de **Tarefas recorrentes atualizadas**, em Mensagens.

Tarefa gerada de novo ou no lugar de outra é uma tarefa nova: o cliente recebe o aviso normal de tarefa criada, se estiver ligado.

Em tarefas antigas, de antes deste recurso, o Tramita não sabe se alguém editou o texto. Se título, instruções, prioridade ou visibilidade estiverem diferentes da recorrência, a tarefa aparece como **possível edição à mão** e não é apagada. Para usar o texto da recorrência, marque **Atualizar também título, instruções e prioridade**.

Tarefas concluídas ou desconsideradas não mudam. Se alguém mexer numa tarefa depois da prévia, ela não é apagada: aparece no resultado como **ficou como estava**.

Para uma tarefa só, abra a tarefa e use **Atualizar pelo modelo** (só o Admin).

### Tarefas faltando
O **Dashboard** avisa o Admin e o Gerente do que não foi gerado. Quem resolve é o Admin:

- **3 tarefas recorrentes não foram geradas** — a geração falhou. Aparece o motivo; corrija e clique em **Gerar novamente**, ou use **Dispensar**.
- **Faltam 3 tarefas recorrentes** — meses já abertos em que a geração automática ainda não respondia pelo cliente. O Tramita não cria sozinho: escolha **Gerar** ou **Dispensar**.

### Geração manual
**Configurações › Geração manual** gera meses inteiros, de **todas as recorrências ativas** de uma vez, com a mesma prévia. Serve para um mês passado que faltou ou para adiantar um mês à frente, até 12 meses para cada lado. **Últimas gerações em lote** mostra o andamento e o resultado de cada uma.

Excluir uma tarefa recorrente só é possível sem clientes vinculados; as tarefas já geradas continuam.
