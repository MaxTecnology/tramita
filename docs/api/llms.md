# Tramita API

- **OpenAPI Version:** `3.2.0`
- **API Version:** `1.0.0`

API do Tramita (AutoHubs): processos, ordens de serviço, tarefas e portal do cliente de escritórios contábeis. Toda rota privada usa `Authorization: Bearer <accessToken>` (JWT RS256, 15 min; renove em POST /auth/refresh). Erros sempre como `{ "message": "..." }` em pt-BR. Multi-tenant: tudo é filtrado pela organização do token.

## Contents

**Operations**

- [POST /auth/login](#scalar-operation-post-authlogin)
- [POST /auth/login/office](#scalar-operation-post-authloginoffice)
- [POST /auth/refresh](#scalar-operation-post-authrefresh)
- [POST /auth/logout](#scalar-operation-post-authlogout)
- [POST /auth/app/login](#scalar-operation-post-authapplogin)
- [POST /auth/app/login/office](#scalar-operation-post-authapploginoffice)
- [POST /auth/app/refresh](#scalar-operation-post-authapprefresh)
- [POST /auth/app/logout](#scalar-operation-post-authapplogout)
- [PUT /auth/app/push](#scalar-operation-put-authapppush)
- [GET /auth/app/version](#scalar-operation-get-authappversion)
- [POST /auth/change-password](#scalar-operation-post-authchange-password)
- [GET /auth/me](#scalar-operation-get-authme)
- [PATCH /auth/me](#scalar-operation-patch-authme)
- [GET /master/plans](#scalar-operation-get-masterplans)
- [POST /master/plans](#scalar-operation-post-masterplans)
- [PATCH /master/plans/{id}](#scalar-operation-patch-masterplansid)
- [DELETE /master/plans/{id}](#scalar-operation-delete-masterplansid)
- [GET /master/organizations](#scalar-operation-get-masterorganizations)
- [POST /master/organizations](#scalar-operation-post-masterorganizations)
- [GET /master/organizations/{id}](#scalar-operation-get-masterorganizationsid)
- [PATCH /master/organizations/{id}](#scalar-operation-patch-masterorganizationsid)
- [POST /master/organizations/{orgId}/users/{userId}/reset-password](#scalar-operation-post-masterorganizationsorgidusersuseridreset-password)
- [GET /master/revenue](#scalar-operation-get-masterrevenue)
- [GET /organizations/plans](#scalar-operation-get-organizationsplans)
- [GET /organizations/signup-status](#scalar-operation-get-organizationssignup-status)
- [POST /organizations/register](#scalar-operation-post-organizationsregister)
- [GET /org/subscription](#scalar-operation-get-orgsubscription)
- [POST /org/subscription/change-plan](#scalar-operation-post-orgsubscriptionchange-plan)
- [GET /org/logo](#scalar-operation-get-orglogo)
- [POST /org/logo](#scalar-operation-post-orglogo)
- [DELETE /org/logo](#scalar-operation-delete-orglogo)
- [POST /webhooks/asaas](#scalar-operation-post-webhooksasaas)
- [GET /auth/password/link-validity](#scalar-operation-get-authpasswordlink-validity)
- [POST /auth/password/forgot](#scalar-operation-post-authpasswordforgot)
- [POST /auth/password/token/inspect](#scalar-operation-post-authpasswordtokeninspect)
- [POST /auth/password/token/renew](#scalar-operation-post-authpasswordtokenrenew)
- [POST /auth/password/token](#scalar-operation-post-authpasswordtoken)
- [GET /users/me](#scalar-operation-get-usersme)
- [PATCH /users/me](#scalar-operation-patch-usersme)
- [GET /users/options](#scalar-operation-get-usersoptions)
- [GET /users](#scalar-operation-get-users)
- [POST /users](#scalar-operation-post-users)
- [POST /users/{id}/reactivate](#scalar-operation-post-usersidreactivate)
- [DELETE /users/{id}](#scalar-operation-delete-usersid)
- [PATCH /users/{id}](#scalar-operation-patch-usersid)
- [POST /users/{id}/reset-password](#scalar-operation-post-usersidreset-password)
- [POST /users/{id}/invite](#scalar-operation-post-usersidinvite)
- [GET /users/{id}/portfolio](#scalar-operation-get-usersidportfolio)
- [POST /users/{id}/transfer](#scalar-operation-post-usersidtransfer)
- [GET /clients](#scalar-operation-get-clients)
- [POST /clients](#scalar-operation-post-clients)
- [GET /clients/lookup-cnpj/{cnpj}](#scalar-operation-get-clientslookup-cnpjcnpj)
- [GET /clients/search-users](#scalar-operation-get-clientssearch-users)
- [DELETE /clients/{id}](#scalar-operation-delete-clientsid)
- [PATCH /clients/{id}](#scalar-operation-patch-clientsid)
- [GET /clients/{id}/open-items](#scalar-operation-get-clientsidopen-items)
- [POST /clients/{id}/reactivate](#scalar-operation-post-clientsidreactivate)
- [GET /clients/{id}/users](#scalar-operation-get-clientsidusers)
- [GET /clients/{id}/assignments](#scalar-operation-get-clientsidassignments)
- [GET /clients/import/template](#scalar-operation-get-clientsimporttemplate)
- [POST /clients/import](#scalar-operation-post-clientsimport)
- [GET /clients/import](#scalar-operation-get-clientsimport)
- [POST /clients/import/{id}/confirm](#scalar-operation-post-clientsimportidconfirm)
- [GET /clients/import/{id}/errors.xlsx](#scalar-operation-get-clientsimportiderrorsxlsx)
- [GET /clients/import/{id}](#scalar-operation-get-clientsimportid)
- [GET /template-imports/template](#scalar-operation-get-template-importstemplate)
- [POST /template-imports](#scalar-operation-post-template-imports)
- [GET /template-imports](#scalar-operation-get-template-imports)
- [POST /template-imports/{id}/confirm](#scalar-operation-post-template-importsidconfirm)
- [GET /template-imports/{id}](#scalar-operation-get-template-importsid)
- [GET /boards](#scalar-operation-get-boards)
- [POST /boards](#scalar-operation-post-boards)
- [GET /boards/{id}](#scalar-operation-get-boardsid)
- [PATCH /boards/{id}](#scalar-operation-patch-boardsid)
- [GET /boards/{id}/tasks/search](#scalar-operation-get-boardsidtaskssearch)
- [POST /columns/{columnId}/tasks](#scalar-operation-post-columnscolumnidtasks)
- [GET /tasks](#scalar-operation-get-tasks)
- [POST /tasks/assume-bulk](#scalar-operation-post-tasksassume-bulk)
- [POST /tasks/{id}/assume](#scalar-operation-post-tasksidassume)
- [PATCH /tasks/{id}/move](#scalar-operation-patch-tasksidmove)
- [DELETE /tasks/{id}](#scalar-operation-delete-tasksid)
- [PATCH /tasks/{id}](#scalar-operation-patch-tasksid)
- [POST /tasks/{id}/reconsider](#scalar-operation-post-tasksidreconsider)
- [GET /tasks/{id}/history](#scalar-operation-get-tasksidhistory)
- [GET /tasks/{id}/actions](#scalar-operation-get-tasksidactions)
- [POST /tasks/{id}/model-update/preview](#scalar-operation-post-tasksidmodel-updatepreview)
- [POST /tasks/{id}/model-update](#scalar-operation-post-tasksidmodel-update)
- [GET /tasks/{taskId}/comments](#scalar-operation-get-taskstaskidcomments)
- [POST /tasks/{taskId}/comments](#scalar-operation-post-taskstaskidcomments)
- [DELETE /comments/{id}](#scalar-operation-delete-commentsid)
- [GET /notifications/config](#scalar-operation-get-notificationsconfig)
- [PATCH /notifications/config](#scalar-operation-patch-notificationsconfig)
- [POST /notifications/config/test-whatsapp](#scalar-operation-post-notificationsconfigtest-whatsapp)
- [POST /notifications/config/test-email](#scalar-operation-post-notificationsconfigtest-email)
- [POST /notifications/templates/preview](#scalar-operation-post-notificationstemplatespreview)
- [GET /notifications/templates/{event}/{channel}](#scalar-operation-get-notificationstemplateseventchannel)
- [PUT /notifications/templates/{event}/{channel}](#scalar-operation-put-notificationstemplateseventchannel)
- [DELETE /notifications/templates/{event}/{channel}](#scalar-operation-delete-notificationstemplateseventchannel)
- [POST /notifications/config/sla-sound](#scalar-operation-post-notificationsconfigsla-sound)
- [DELETE /notifications/config/sla-sound](#scalar-operation-delete-notificationsconfigsla-sound)
- [GET /notifications/logs](#scalar-operation-get-notificationslogs)
- [GET /portal/clients](#scalar-operation-get-portalclients)
- [GET /portal/office](#scalar-operation-get-portaloffice)
- [GET /portal/tasks/{taskId}/history](#scalar-operation-get-portaltaskstaskidhistory)
- [GET /portal/tasks/{taskId}/documents](#scalar-operation-get-portaltaskstaskiddocuments)
- [POST /portal/tasks/{taskId}/documents/requests/{reqId}/upload](#scalar-operation-post-portaltaskstaskiddocumentsrequestsreqidupload)
- [GET /portal/departments](#scalar-operation-get-portaldepartments)
- [GET /portal/services](#scalar-operation-get-portalservices)
- [POST /portal/requests](#scalar-operation-post-portalrequests)
- [GET /portal/requests](#scalar-operation-get-portalrequests)
- [GET /portal/requests/{id}](#scalar-operation-get-portalrequestsid)
- [PATCH /portal/requests/{id}/cancel](#scalar-operation-patch-portalrequestsidcancel)
- [POST /portal/requests/{id}/attachments](#scalar-operation-post-portalrequestsidattachments)
- [GET /portal/home](#scalar-operation-get-portalhome)
- [GET /portal/conversations](#scalar-operation-get-portalconversations)
- [GET /portal/document-requests/months](#scalar-operation-get-portaldocument-requestsmonths)
- [GET /portal/document-requests](#scalar-operation-get-portaldocument-requests)
- [POST /portal/tasks/{taskId}/documents/requests/{reqId}/not-applicable](#scalar-operation-post-portaltaskstaskiddocumentsrequestsreqidnot-applicable)
- [DELETE /portal/tasks/{taskId}/documents/requests/{reqId}/not-applicable](#scalar-operation-delete-portaltaskstaskiddocumentsrequestsreqidnot-applicable)
- [DELETE /portal/tasks/{taskId}/documents/requests/{reqId}/file](#scalar-operation-delete-portaltaskstaskiddocumentsrequestsreqidfile)
- [GET /portal/protocols](#scalar-operation-get-portalprotocols)
- [POST /portal/protocols/{id}/pay](#scalar-operation-post-portalprotocolsidpay)
- [DELETE /portal/protocols/{id}/pay](#scalar-operation-delete-portalprotocolsidpay)
- [GET /portal/protocols/{id}](#scalar-operation-get-portalprotocolsid)
- [GET /portal/protocols/{id}/download](#scalar-operation-get-portalprotocolsiddownload)
- [POST /stream/ticket](#scalar-operation-post-streamticket)
- [GET /notifications/stream](#scalar-operation-get-notificationsstream)
- [GET /boards/{id}/stream](#scalar-operation-get-boardsidstream)
- [POST /tasks/{id}/attachments](#scalar-operation-post-tasksidattachments)
- [GET /tasks/{id}/attachments](#scalar-operation-get-tasksidattachments)
- [DELETE /tasks/{id}/attachments/{attachmentId}](#scalar-operation-delete-tasksidattachmentsattachmentid)
- [GET /tasks/{id}/documents](#scalar-operation-get-tasksiddocuments)
- [POST /tasks/{id}/documents/requests](#scalar-operation-post-tasksiddocumentsrequests)
- [POST /tasks/{id}/documents/deliveries](#scalar-operation-post-tasksiddocumentsdeliveries)
- [PATCH /tasks/{id}/documents/requests/{reqId}](#scalar-operation-patch-tasksiddocumentsrequestsreqid)
- [POST /tasks/{id}/documents/deliveries/{reqId}/upload](#scalar-operation-post-tasksiddocumentsdeliveriesreqidupload)
- [POST /tasks/{id}/documents/deliveries/{reqId}/check](#scalar-operation-post-tasksiddocumentsdeliveriesreqidcheck)
- [POST /tasks/{id}/documents/requests/{reqId}/upload](#scalar-operation-post-tasksiddocumentsrequestsreqidupload)
- [GET /requests/stream](#scalar-operation-get-requestsstream)
- [GET /requests](#scalar-operation-get-requests)
- [GET /requests/pending-count](#scalar-operation-get-requestspending-count)
- [GET /requests/{id}](#scalar-operation-get-requestsid)
- [POST /requests/{id}/approve](#scalar-operation-post-requestsidapprove)
- [POST /requests/{id}/reject](#scalar-operation-post-requestsidreject)
- [POST /requests/{id}/needs-info](#scalar-operation-post-requestsidneeds-info)
- [POST /requests/{id}/cancel](#scalar-operation-post-requestsidcancel)
- [GET /requests/{requestId}/comments](#scalar-operation-get-requestsrequestidcomments)
- [POST /requests/{requestId}/comments](#scalar-operation-post-requestsrequestidcomments)
- [DELETE /request-comments/{id}](#scalar-operation-delete-request-commentsid)
- [POST /tasks/{taskId}/protocols](#scalar-operation-post-taskstaskidprotocols)
- [GET /tasks/{taskId}/protocols](#scalar-operation-get-taskstaskidprotocols)
- [GET /protocols/summary](#scalar-operation-get-protocolssummary)
- [GET /protocols/unpaid/summary](#scalar-operation-get-protocolsunpaidsummary)
- [GET /protocols/unpaid](#scalar-operation-get-protocolsunpaid)
- [GET /protocols](#scalar-operation-get-protocols)
- [GET /protocols/{id}](#scalar-operation-get-protocolsid)
- [POST /protocols/{id}/replace](#scalar-operation-post-protocolsidreplace)
- [PATCH /protocols/{id}/payment](#scalar-operation-patch-protocolsidpayment)
- [POST /protocols/{id}/cancel](#scalar-operation-post-protocolsidcancel)
- [GET /protocols/{id}/receipt](#scalar-operation-get-protocolsidreceipt)
- [GET /dashboard/metrics](#scalar-operation-get-dashboardmetrics)
- [GET /dashboard/team-members](#scalar-operation-get-dashboardteam-members)
- [GET /dashboard/productivity](#scalar-operation-get-dashboardproductivity)
- [GET /departments](#scalar-operation-get-departments)
- [POST /departments](#scalar-operation-post-departments)
- [PATCH /departments/{id}](#scalar-operation-patch-departmentsid)
- [DELETE /departments/{id}](#scalar-operation-delete-departmentsid)
- [GET /holidays](#scalar-operation-get-holidays)
- [POST /holidays](#scalar-operation-post-holidays)
- [GET /holidays/days](#scalar-operation-get-holidaysdays)
- [DELETE /holidays/{id}](#scalar-operation-delete-holidaysid)
- [GET /municipalities](#scalar-operation-get-municipalities)
- [GET /os-models](#scalar-operation-get-os-models)
- [POST /os-models](#scalar-operation-post-os-models)
- [GET /os-models/{id}](#scalar-operation-get-os-modelsid)
- [DELETE /os-models/{id}](#scalar-operation-delete-os-modelsid)
- [PATCH /os-models/{id}](#scalar-operation-patch-os-modelsid)
- [GET /boards/{id}/stage-times](#scalar-operation-get-boardsidstage-times)
- [GET /dashboard/os](#scalar-operation-get-dashboardos)
- [GET /os](#scalar-operation-get-os)
- [POST /os](#scalar-operation-post-os)
- [POST /boards/{id}/os](#scalar-operation-post-boardsidos)
- [POST /tasks/{id}/release](#scalar-operation-post-tasksidrelease)
- [GET /delay-reasons](#scalar-operation-get-delay-reasons)
- [POST /delay-reasons](#scalar-operation-post-delay-reasons)
- [PATCH /delay-reasons/{id}](#scalar-operation-patch-delay-reasonsid)
- [DELETE /delay-reasons/{id}](#scalar-operation-delete-delay-reasonsid)
- [PATCH /tasks/{id}/delay-reason](#scalar-operation-patch-tasksiddelay-reason)
- [PATCH /boards/{id}/delay-reason](#scalar-operation-patch-boardsiddelay-reason)
- [GET /recurring-templates](#scalar-operation-get-recurring-templates)
- [POST /recurring-templates](#scalar-operation-post-recurring-templates)
- [GET /recurring-templates/failed-generations](#scalar-operation-get-recurring-templatesfailed-generations)
- [GET /recurring-templates/missing](#scalar-operation-get-recurring-templatesmissing)
- [GET /recurring-templates/generation-rule](#scalar-operation-get-recurring-templatesgeneration-rule)
- [PUT /recurring-templates/generation-rule](#scalar-operation-put-recurring-templatesgeneration-rule)
- [GET /recurring-templates/{id}](#scalar-operation-get-recurring-templatesid)
- [DELETE /recurring-templates/{id}](#scalar-operation-delete-recurring-templatesid)
- [PATCH /recurring-templates/{id}](#scalar-operation-patch-recurring-templatesid)
- [GET /recurring-templates/{id}/assignments](#scalar-operation-get-recurring-templatesidassignments)
- [POST /recurring-templates/{id}/assignments](#scalar-operation-post-recurring-templatesidassignments)
- [GET /recurring-templates/{id}/generation-log](#scalar-operation-get-recurring-templatesidgeneration-log)
- [GET /recurring-templates/by-client/{clientId}](#scalar-operation-get-recurring-templatesby-clientclientid)
- [GET /recurring-templates/batches](#scalar-operation-get-recurring-templatesbatches)
- [POST /recurring-templates/batches](#scalar-operation-post-recurring-templatesbatches)
- [GET /recurring-templates/batches/{id}](#scalar-operation-get-recurring-templatesbatchesid)
- [POST /recurring-templates/batches/preview](#scalar-operation-post-recurring-templatesbatchespreview)
- [POST /recurring-templates/{id}/task-updates/preview](#scalar-operation-post-recurring-templatesidtask-updatespreview)
- [POST /recurring-templates/{id}/task-updates](#scalar-operation-post-recurring-templatesidtask-updates)
- [POST /recurring-templates/generation-rule/preview](#scalar-operation-post-recurring-templatesgeneration-rulepreview)
- [POST /recurring-templates/occurrences/skip](#scalar-operation-post-recurring-templatesoccurrencesskip)
- [PATCH /recurring-templates/{id}/assignments/{assignmentId}](#scalar-operation-patch-recurring-templatesidassignmentsassignmentid)
- [DELETE /recurring-templates/{id}/assignments/{assignmentId}](#scalar-operation-delete-recurring-templatesidassignmentsassignmentid)
- [POST /recurring-templates/{id}/assignments/bulk-generate](#scalar-operation-post-recurring-templatesidassignmentsbulk-generate)
- [GET /client-users](#scalar-operation-get-client-users)
- [POST /client-users](#scalar-operation-post-client-users)
- [POST /client-users/invites/runs](#scalar-operation-post-client-usersinvitesruns)
- [POST /client-users/invites/runs/preview](#scalar-operation-post-client-usersinvitesrunspreview)
- [GET /client-users/invites/runs/current](#scalar-operation-get-client-usersinvitesrunscurrent)
- [POST /client-users/invites/runs/{id}/pause](#scalar-operation-post-client-usersinvitesrunsidpause)
- [POST /client-users/invites/runs/{id}/cancel](#scalar-operation-post-client-usersinvitesrunsidcancel)
- [POST /client-users/invites/runs/{id}/resume](#scalar-operation-post-client-usersinvitesrunsidresume)
- [GET /client-users/{id}](#scalar-operation-get-client-usersid)
- [PATCH /client-users/{id}](#scalar-operation-patch-client-usersid)
- [DELETE /client-users/{id}](#scalar-operation-delete-client-usersid)
- [POST /client-users/{id}/invite](#scalar-operation-post-client-usersidinvite)
- [GET /process-templates](#scalar-operation-get-process-templates)
- [POST /process-templates](#scalar-operation-post-process-templates)
- [GET /process-templates/{id}](#scalar-operation-get-process-templatesid)
- [DELETE /process-templates/{id}](#scalar-operation-delete-process-templatesid)
- [PATCH /process-templates/{id}](#scalar-operation-patch-process-templatesid)
- [GET /sla/config](#scalar-operation-get-slaconfig)
- [GET /sla/custom-sound-url](#scalar-operation-get-slacustom-sound-url)
- [GET /sla/preferences](#scalar-operation-get-slapreferences)
- [PATCH /sla/preferences](#scalar-operation-patch-slapreferences)
- [POST /document-reader/upload](#scalar-operation-post-document-readerupload)
- [GET /document-reader/fila](#scalar-operation-get-document-readerfila)
- [GET /document-reader/{id}/visualizar](#scalar-operation-get-document-readeridvisualizar)
- [GET /document-reader/rejeitados](#scalar-operation-get-document-readerrejeitados)
- [GET /document-reader/obrigacoes](#scalar-operation-get-document-readerobrigacoes)
- [POST /document-reader/obrigacoes](#scalar-operation-post-document-readerobrigacoes)
- [GET /document-reader/metricas](#scalar-operation-get-document-readermetricas)
- [POST /document-reader/confirmar-lote](#scalar-operation-post-document-readerconfirmar-lote)
- [POST /document-reader/{id}/confirmar](#scalar-operation-post-document-readeridconfirmar)
- [POST /document-reader/{id}/trocar-tarefa](#scalar-operation-post-document-readeridtrocar-tarefa)
- [POST /document-reader/{id}/rejeitar](#scalar-operation-post-document-readeridrejeitar)
- [POST /document-reader/{id}/reabrir](#scalar-operation-post-document-readeridreabrir)
- [GET /notifications](#scalar-operation-get-notifications)
- [GET /notifications/unread-count](#scalar-operation-get-notificationsunread-count)
- [POST /notifications/read-all](#scalar-operation-post-notificationsread-all)
- [POST /notifications/read-by-task](#scalar-operation-post-notificationsread-by-task)
- [POST /notifications/read-by-request](#scalar-operation-post-notificationsread-by-request)
- [POST /notifications/{id}/read](#scalar-operation-post-notificationsidread)
- [POST /notifications/{id}/unread](#scalar-operation-post-notificationsidunread)
- [GET /tasks/{id}/approvals](#scalar-operation-get-tasksidapprovals)
- [POST /tasks/{id}/approvals](#scalar-operation-post-tasksidapprovals)
- [POST /approvals/{id}/close](#scalar-operation-post-approvalsidclose)
- [POST /portal/approvals/{id}/approve](#scalar-operation-post-portalapprovalsidapprove)
- [POST /portal/approvals/{id}/request-changes](#scalar-operation-post-portalapprovalsidrequest-changes)
- [POST /document-reader/modelos/analisar](#scalar-operation-post-document-readermodelosanalisar)
- [GET /document-reader/modelos](#scalar-operation-get-document-readermodelos)
- [POST /document-reader/modelos](#scalar-operation-post-document-readermodelos)
- [POST /document-reader/modelos/verificar-colisao](#scalar-operation-post-document-readermodelosverificar-colisao)
- [PATCH /document-reader/modelos/{id}](#scalar-operation-patch-document-readermodelosid)
- [DELETE /document-reader/modelos/{id}](#scalar-operation-delete-document-readermodelosid)

<a id="scalar-context-global-servers"></a>

## Servers

- **URL:** `https://api.tramita.autohubs.com.br`
  - **Description:** Produção
- **URL:** `http://localhost:3000`
  - **Description:** Local

## Operations

<a id="scalar-operation-post-authlogin"></a>

### Entrar com e-mail e senha

- **Method:** `POST`
- **Path:** `/auth/login`
- **Tags:** Autenticação

Devolve `accessToken` (15 min) e `refreshToken`. Depois de 10 tentativas erradas (configurável) numa janela de 15 minutos, a conta fica bloqueada até a janela acabar. Aceita 30 logins por minuto do mesmo endereço IP (configurável). Com `chooseOffice: true`, se o mesmo e-mail e senha abrirem mais de um acesso, a resposta traz `{ choiceToken, accounts: [{ id, role, orgName }] }` no lugar da sessão.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`email` (required)**: `string`, format: `email`, maxLength: `254`
- **`password` (required)**: `string`, minLength: `1`, maxLength: `1000`
- **`chooseOffice`**: `boolean`

<a id="scalar-example-1"></a>

**Generated example:**

```json
{
  "email": "hello@example.com",
  "password": "",
  "chooseOffice": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authloginoffice"></a>

### Entrar na contabilidade escolhida

- **Method:** `POST`
- **Path:** `/auth/login/office`
- **Tags:** Autenticação

Pública. Troca o `choiceToken` do login pela sessão do acesso escolhido em `accounts`. O código vale 5 minutos e uma única vez; 401 se venceu, já foi usado ou o acesso mudou nesse meio-tempo.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`accountId` (required)**: `string`, minLength: `1`
- **`choiceToken` (required)**: `string`, format: `uuid`

<a id="scalar-example-2"></a>

**Generated example:**

```json
{
  "choiceToken": "123e4567-e89b-12d3-a456-426614174000",
  "accountId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authrefresh"></a>

### Renovar a sessão

- **Method:** `POST`
- **Path:** `/auth/refresh`
- **Tags:** Autenticação

Troca o `refreshToken` por um novo par de tokens. Recusa a sessão de usuário desativado ou com papel alterado.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`refreshToken` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-3"></a>

**Generated example:**

```json
{
  "refreshToken": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authlogout"></a>

### Sair

- **Method:** `POST`
- **Path:** `/auth/logout`
- **Tags:** Autenticação

Invalida o `refreshToken` informado.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`refreshToken` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-4"></a>

**Generated example:**

```json
{
  "refreshToken": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authapplogin"></a>

### Entrar pelo aplicativo do cliente

- **Method:** `POST`
- **Path:** `/auth/app/login`
- **Tags:** Autenticação

Pública, só para clientes (403 para a equipe do escritório). Mesmos limites de tentativas do login. Abre a sessão do celular, que vale 90 dias a partir do último uso. Se o e-mail e a senha abrirem mais de uma contabilidade, a resposta traz `{ choiceToken, accounts }` no lugar da sessão.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`device` (required)**: `object`, no additional properties
  - **`appVersion` (required)**: `string`, maxLength: `20`, pattern: `^\d+\.\d+\.\d+$`
  - **`model` (required)**: `string`, minLength: `1`, maxLength: `100`
  - **`platform` (required)**: `string`, possible values: `"IOS", "ANDROID"`
- **`email` (required)**: `string`, format: `email`, maxLength: `254`
- **`password` (required)**: `string`, minLength: `1`, maxLength: `1000`

<a id="scalar-example-5"></a>

**Generated example:**

```json
{
  "email": "hello@example.com",
  "password": "",
  "device": {
    "platform": "IOS",
    "model": "",
    "appVersion": ""
  }
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authapploginoffice"></a>

### Entrar na contabilidade escolhida, pelo aplicativo

- **Method:** `POST`
- **Path:** `/auth/app/login/office`
- **Tags:** Autenticação

Pública. Troca o `choiceToken` pela sessão do celular naquela contabilidade. O código vale 5 minutos e uma única vez.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`accountId` (required)**: `string`, minLength: `1`
- **`choiceToken` (required)**: `string`, format: `uuid`
- **`device` (required)**: `object`, no additional properties
  - **`appVersion` (required)**: `string`, maxLength: `20`, pattern: `^\d+\.\d+\.\d+$`
  - **`model` (required)**: `string`, minLength: `1`, maxLength: `100`
  - **`platform` (required)**: `string`, possible values: `"IOS", "ANDROID"`

<a id="scalar-example-6"></a>

**Generated example:**

```json
{
  "choiceToken": "123e4567-e89b-12d3-a456-426614174000",
  "accountId": "",
  "device": {
    "platform": "IOS",
    "model": "",
    "appVersion": ""
  }
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authapprefresh"></a>

### Renovar a sessão do aplicativo

- **Method:** `POST`
- **Path:** `/auth/app/refresh`
- **Tags:** Autenticação

Devolve um novo `accessToken` e um novo `refreshToken`: o aplicativo guarda o novo no lugar do anterior. O anterior ainda serve enquanto o novo não for usado (resposta perdida no caminho). Um token já substituído que reaparece encerra a sessão. 401: entrar de novo.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`appVersion` (required)**: `string`, maxLength: `20`, pattern: `^\d+\.\d+\.\d+$`
- **`refreshToken` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-7"></a>

**Generated example:**

```json
{
  "refreshToken": "",
  "appVersion": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authapplogout"></a>

### Sair do aplicativo

- **Method:** `POST`
- **Path:** `/auth/app/logout`
- **Tags:** Autenticação

Encerra só a sessão daquele celular naquela contabilidade.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`refreshToken` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-8"></a>

**Generated example:**

```json
{
  "refreshToken": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-put-authapppush"></a>

### Ligar ou desligar as notificações do celular

- **Method:** `PUT`
- **Path:** `/auth/app/push`
- **Tags:** Autenticação

O aplicativo manda o token de notificação do aparelho e o `refreshToken` de todas as contabilidades abertas nele. Os avisos passam a ir só para essas sessões: qualquer outra com o mesmo token é desligada. `pushToken: null` desliga. 401 se nenhuma das sessões vale.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`pushToken` (required)**: `string | null`, maxLength: `200`, pattern: `^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$`
- **`refreshTokens` (required)**: `array`, minItems: `1`, maxItems: `20`

  **Items:**

  `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-9"></a>

**Generated example:**

```json
{
  "pushToken": "",
  "refreshTokens": [
    ""
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-authappversion"></a>

### Conferir a versão do aplicativo

- **Method:** `GET`
- **Path:** `/auth/app/version`
- **Tags:** Autenticação

Pública. `{ supported, minimumVersion }`: se a versão instalada ainda serve. Mínimas em `APP_MIN_VERSION_IOS` e `APP_MIN_VERSION_ANDROID`; sem elas, toda versão serve.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Query parameters

- **`platform` (required)**: `string`, possible values: `"IOS", "ANDROID"`
- **`version` (required)**: `string`, maxLength: `20`, pattern: `^\d+\.\d+\.\d+$`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authchange-password"></a>

### Trocar a própria senha

- **Method:** `POST`
- **Path:** `/auth/change-password`
- **Tags:** Autenticação

Encerra as outras sessões do usuário; mantém a do `keepRefreshToken` (portal ou aplicativo). Depois de 10 tentativas com a senha atual errada (configurável) em 15 minutos, 429.

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`currentPassword` (required)**: `string`, minLength: `1`, maxLength: `1000`
- **`newPassword` (required)**: `string`
- **`keepRefreshToken`**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-10"></a>

**Generated example:**

```json
{
  "currentPassword": "",
  "newPassword": "",
  "keepRefreshToken": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-authme"></a>

### Perfil de quem está logado

- **Method:** `GET`
- **Path:** `/auth/me`
- **Tags:** Autenticação

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-authme"></a>

### Atualizar o próprio perfil

- **Method:** `PATCH`
- **Path:** `/auth/me`
- **Tags:** Autenticação

Campo não enviado não muda. `phone` vazio ou `null` apaga o telefone; preenchido, é gravado só com números e o 55 na frente, e 400 se não for um telefone brasileiro.

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name`**: `string`, minLength: `2`, maxLength: `200`
- **`phone`**: `string | null`, maxLength: `40`

<a id="scalar-example-11"></a>

**Generated example:**

```json
{
  "name": "",
  "phone": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-masterplans"></a>

### Listar planos

- **Method:** `GET`
- **Path:** `/master/plans`
- **Tags:** Master (AutoHubs)

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-masterplans"></a>

### Criar plano

- **Method:** `POST`
- **Path:** `/master/plans`
- **Tags:** Master (AutoHubs)

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`maxClients` (required)**: `integer`, exclusiveMinimum: `0`
- **`name` (required)**: `string`, minLength: `1`
- **`priceMonthly` (required)**: `number`, exclusiveMinimum: `0`
- **`features`**: `object`, default: `{}`

  **Additional properties:**

  `boolean`

<a id="scalar-example-12"></a>

**Generated example:**

```json
{
  "name": "",
  "maxClients": 1,
  "priceMonthly": 1,
  "features": {}
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-masterplansid"></a>

### Alterar plano

- **Method:** `PATCH`
- **Path:** `/master/plans/{id}`
- **Tags:** Master (AutoHubs)

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`features`**: `object`, default: `{}`

  **Additional properties:**

  `boolean`
- **`maxClients`**: `integer`, exclusiveMinimum: `0`
- **`name`**: `string`, minLength: `1`
- **`priceMonthly`**: `number`, exclusiveMinimum: `0`

<a id="scalar-example-13"></a>

**Generated example:**

```json
{
  "name": "",
  "maxClients": 1,
  "priceMonthly": 1,
  "features": {}
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-masterplansid"></a>

### Desativar plano

- **Method:** `DELETE`
- **Path:** `/master/plans/{id}`
- **Tags:** Master (AutoHubs)

Exclusão lógica: escritórios no plano continuam nele.

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-masterorganizations"></a>

### Listar escritórios

- **Method:** `GET`
- **Path:** `/master/organizations`
- **Tags:** Master (AutoHubs)

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-masterorganizations"></a>

### Cadastrar escritório pelo painel master

- **Method:** `POST`
- **Path:** `/master/organizations`
- **Tags:** Master (AutoHubs)

`access: "invite"` (padrão) envia ao administrador um convite para criar a senha, depois de tudo salvo (cobrança inclusive), e devolve `invite: { email, whatsapp }`. `access: "password"` gera uma senha provisória devolvida uma única vez em `temporaryPassword`.

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`adminName` (required)**: `string`, minLength: `2`
- **`createAsaasSubscription` (required)**: `boolean`
- **`email` (required)**: `string`, format: `email`
- **`name` (required)**: `string`, minLength: `2`
- **`planId` (required)**: `string`, minLength: `1`
- **`access`**: `string`, possible values: `"invite", "password"`, default: `"invite"`
- **`cnpj`**: `string`
- **`manualNextDueDate`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`phone`**: `string`

<a id="scalar-example-14"></a>

**Generated example:**

```json
{
  "name": "",
  "email": "hello@example.com",
  "phone": "",
  "cnpj": "",
  "planId": "",
  "adminName": "",
  "access": "invite",
  "createAsaasSubscription": true,
  "manualNextDueDate": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-masterorganizationsid"></a>

### Detalhe do escritório

- **Method:** `GET`
- **Path:** `/master/organizations/{id}`
- **Tags:** Master (AutoHubs)

Assinatura, plano, uso e usuários.

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-masterorganizationsid"></a>

### Alterar escritório

- **Method:** `PATCH`
- **Path:** `/master/organizations/{id}`
- **Tags:** Master (AutoHubs)

Plano (mesmo limite de clientes e mesma regra de cobrança da troca feita pelo escritório), situação da assinatura e vencimento do acordo direto.

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`manualNextDueDate`**: `string | null`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`planId`**: `string`
- **`subscriptionStatus`**: `string`, possible values: `"ACTIVE", "SUSPENDED", "CANCELLED", "GRACE_PERIOD", "TRIAL"`

<a id="scalar-example-15"></a>

**Generated example:**

```json
{
  "planId": "",
  "subscriptionStatus": "ACTIVE",
  "manualNextDueDate": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-masterorganizationsorgidusersuseridreset-password"></a>

### Gerar senha provisória para usuário de um escritório

- **Method:** `POST`
- **Path:** `/master/organizations/{orgId}/users/{userId}/reset-password`
- **Tags:** Master (AutoHubs)

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`orgId` (required)**: `string`
- **`userId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-masterrevenue"></a>

### Receita e assinaturas da AutoHubs

- **Method:** `GET`
- **Path:** `/master/revenue`
- **Tags:** Master (AutoHubs)

**Quem pode:** Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-organizationsplans"></a>

### Planos à venda (página pública de cadastro)

- **Method:** `GET`
- **Path:** `/organizations/plans`
- **Tags:** Cadastro público

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-organizationssignup-status"></a>

### Se o cadastro público está aberto

- **Method:** `GET`
- **Path:** `/organizations/signup-status`
- **Tags:** Cadastro público

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-organizationsregister"></a>

### Cadastrar escritório (autoatendimento)

- **Method:** `POST`
- **Path:** `/organizations/register`
- **Tags:** Cadastro público

Cria o escritório, o administrador e a assinatura no Asaas. Pode estar fechado (veja GET /organizations/signup-status).

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`adminName` (required)**: `string`, minLength: `2`
- **`adminPassword` (required)**: `string`
- **`email` (required)**: `string`, format: `email`
- **`name` (required)**: `string`, minLength: `2`
- **`planId` (required)**: `string`, minLength: `1`
- **`cnpj`**: `string`
- **`phone`**: `string`

<a id="scalar-example-16"></a>

**Generated example:**

```json
{
  "name": "",
  "cnpj": "",
  "email": "hello@example.com",
  "phone": "",
  "adminName": "",
  "adminPassword": "",
  "planId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-orgsubscription"></a>

### Assinatura do escritório

- **Method:** `GET`
- **Path:** `/org/subscription`
- **Tags:** Organização

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-orgsubscriptionchange-plan"></a>

### Trocar de plano

- **Method:** `POST`
- **Path:** `/org/subscription/change-plan`
- **Tags:** Organização

Recusa (422) um plano que não comporta os clientes ativos. Por acordo direto, só a AutoHubs troca (403). O plano vale na hora; no Asaas, a cobrança deste mês não muda e as dos meses seguintes, mesmo já emitidas, passam para o valor novo. A AutoHubs recebe um e-mail. Sem a fila (503), nada muda. Se o Asaas não confirma (502), o plano continua o mesmo e o valor anterior é restaurado. Até 10 trocas por hora.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`planId` (required)**: `string`, minLength: `1`

<a id="scalar-example-17"></a>

**Generated example:**

```json
{
  "planId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-orglogo"></a>

### Nome e logo do escritório

- **Method:** `GET`
- **Path:** `/org/logo`
- **Tags:** Organização

Como os clientes veem o escritório no portal: `{ name, logoUrl }`. `logoUrl` é um link temporário, ou nulo sem logo.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-orglogo"></a>

### Enviar o logo do escritório

- **Method:** `POST`
- **Path:** `/org/logo`
- **Tags:** Organização

Substitui o anterior. Aparece no portal dos clientes no lugar do nome.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  PNG, JPG ou WebP de até 1 MB.

<a id="scalar-example-18"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-orglogo"></a>

### Remover o logo do escritório

- **Method:** `DELETE`
- **Path:** `/org/logo`
- **Tags:** Organização

O portal volta a mostrar o nome.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-webhooksasaas"></a>

### Eventos de cobrança do Asaas

- **Method:** `POST`
- **Path:** `/webhooks/asaas`
- **Tags:** Webhooks

Chamado pelo Asaas com o token no header `asaas-access-token`. Atualiza a situação da assinatura; o mesmo evento repetido é ignorado.

**Quem pode:** quem tem a credencial própria da rota (veja Autenticação)

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **asaasToken**: API key in header `asaas-access-token`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-authpasswordlink-validity"></a>

### Validade dos links de senha

- **Method:** `GET`
- **Path:** `/auth/password/link-validity`
- **Tags:** Autenticação

Pública. Devolve `{ inviteHours, resetMinutes }`: por quanto tempo valem o convite (`INVITE_LINK_TTL_HOURS`, padrão 48) e o link de redefinição (`RESET_LINK_TTL_MINUTES`, padrão 60), para as telas informarem o prazo certo.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authpasswordforgot"></a>

### Esqueci minha senha

- **Method:** `POST`
- **Path:** `/auth/password/forgot`
- **Tags:** Autenticação

Sempre responde 202 com a mesma mensagem, exista o e-mail ou não. Se existir (equipe ou portal, ativo), envia por e-mail um link para criar nova senha, válido por 60 minutos (`RESET_LINK_TTL_MINUTES`). No máximo 3 pedidos por e-mail e endereço IP por hora, e 10 por e-mail (`PASSWORD_FORGOT_PER_EMAIL_IP_MAX`, `PASSWORD_FORGOT_PER_EMAIL_MAX`); um pedido novo não invalida o link de redefinição já enviado.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`email` (required)**: `string`, format: `email`, maxLength: `254`

<a id="scalar-example-19"></a>

**Generated example:**

```json
{
  "email": "hello@example.com"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authpasswordtokeninspect"></a>

### Conferir um link de senha

- **Method:** `POST`
- **Path:** `/auth/password/token/inspect`
- **Tags:** Autenticação

Devolve `kind` (`INVITE` ou `RESET`) e o primeiro nome da pessoa (vazio quando não é uma palavra de letras, como um link), para a página de criar senha. O token vai no corpo, nunca no caminho (logs e proxy guardam caminhos). 410 se o link expirou, já foi usado, foi trocado por um mais novo ou a pessoa foi desativada.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`token` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-20"></a>

**Generated example:**

```json
{
  "token": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authpasswordtokenrenew"></a>

### Receber um novo convite

- **Method:** `POST`
- **Path:** `/auth/password/token/renew`
- **Tags:** Autenticação

Pública. Para quem abriu um convite vencido: manda um link novo ao e-mail cadastrado (só e-mail). Vale se o link era o último convite de uma pessoa ativa que ainda não criou a senha, no máximo uma vez por minuto. Resposta sempre igual (202), exista o link ou não.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`token` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-21"></a>

**Generated example:**

```json
{
  "token": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-authpasswordtoken"></a>

### Criar a senha pelo link

- **Method:** `POST`
- **Path:** `/auth/password/token`
- **Tags:** Autenticação

Grava a senha (8 caracteres ou mais, até 72 bytes, com letra, número e caractere especial), encerra as sessões antigas e devolve uma sessão nova, como o login. O link vale uma única vez; 410 se não vale mais.

**Quem pode:** público

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

No authentication required.

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`password` (required)**: `string`
- **`token` (required)**: `string`, minLength: `1`, maxLength: `200`

<a id="scalar-example-22"></a>

**Generated example:**

```json
{
  "token": "",
  "password": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-usersme"></a>

### Meu usuário

- **Method:** `GET`
- **Path:** `/users/me`
- **Tags:** Usuários

Papel, departamentos e o que posso ver. Serve a equipe e o cliente do portal.

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-usersme"></a>

### Atualizar meu usuário

- **Method:** `PATCH`
- **Path:** `/users/me`
- **Tags:** Usuários

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name`**: `string`, minLength: `2`, maxLength: `120`
- **`phone`**: `string | null`, maxLength: `30`

<a id="scalar-example-23"></a>

**Generated example:**

```json
{
  "name": "",
  "phone": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-usersoptions"></a>

### Pessoas para escolher como responsável

- **Method:** `GET`
- **Path:** `/users/options`
- **Tags:** Usuários

Nome e departamentos de cada pessoa ativa da equipe.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-users"></a>

### Listar a equipe

- **Method:** `GET`
- **Path:** `/users`
- **Tags:** Usuários

Ativos por padrão; `status=inactive` lista os desativados (para reativar).

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`status`**: `string`, possible values: `"active", "inactive"`, default: `"active"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-users"></a>

### Cadastrar pessoa da equipe

- **Method:** `POST`
- **Path:** `/users`
- **Tags:** Usuários

`access: "invite"` (padrão) envia um convite com link para a pessoa criar a senha (e-mail, e WhatsApp se o escritório usa e ela tem telefone; vale 48 horas) e devolve em `invite` por quais canais saiu. `access: "password"` gera uma senha provisória que volta uma única vez em `temporaryPassword`. Telefone inválido → 400.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`email` (required)**: `string`, format: `email`, maxLength: `254`
- **`name` (required)**: `string`, minLength: `2`, maxLength: `120`
- **`role` (required)**: `string`, possible values: `"ORG_MANAGER", "ORG_MEMBER"`
- **`access`**: `string`, possible values: `"invite", "password"`, default: `"invite"`
- **`departmentIds`**: `array`, maxItems: `200`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`phone`**: `string`, maxLength: `30`
- **`seesDepartmentWork`**: `boolean`

<a id="scalar-example-24"></a>

**Generated example:**

```json
{
  "name": "",
  "email": "hello@example.com",
  "access": "invite",
  "role": "ORG_MANAGER",
  "phone": "",
  "departmentIds": [
    ""
  ],
  "seesDepartmentWork": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-usersidreactivate"></a>

### Reativar pessoa desativada

- **Method:** `POST`
- **Path:** `/users/{id}/reactivate`
- **Tags:** Usuários

Volta com os mesmos departamentos. 409 se já estiver ativa.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-usersid"></a>

### Remover pessoa da equipe

- **Method:** `DELETE`
- **Path:** `/users/{id}`
- **Tags:** Usuários

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-usersid"></a>

### Alterar pessoa da equipe

- **Method:** `PATCH`
- **Path:** `/users/{id}`
- **Tags:** Usuários

Mudar papel ou desativar encerra as sessões dela.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`departmentIds`**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`email`**: `string`, format: `email`, maxLength: `254`
- **`name`**: `string`, minLength: `2`, maxLength: `120`
- **`phone`**: `string | null`, maxLength: `30`
- **`role`**: `string`, possible values: `"ORG_MANAGER", "ORG_MEMBER"`
- **`seesDepartmentWork`**: `boolean`

<a id="scalar-example-25"></a>

**Generated example:**

```json
{
  "name": "",
  "email": "hello@example.com",
  "role": "ORG_MANAGER",
  "phone": "",
  "departmentIds": [
    ""
  ],
  "seesDepartmentWork": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-usersidreset-password"></a>

### Gerar senha provisória

- **Method:** `POST`
- **Path:** `/users/{id}/reset-password`
- **Tags:** Usuários

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-usersidinvite"></a>

### Reenviar convite

- **Method:** `POST`
- **Path:** `/users/{id}/invite`
- **Tags:** Usuários

Envia um novo link para criar a senha; o anterior deixa de valer. Devolve por quais canais saiu (`{ email, whatsapp }`). 404 fora do escritório; 409 se a pessoa já criou a senha; 429 se reenviado há menos de 1 minuto.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-usersidportfolio"></a>

### Carteira da pessoa

- **Method:** `GET`
- **Path:** `/users/{id}/portfolio`
- **Tags:** Usuários

Clientes, tarefas e recorrências pelas quais ela responde — usado antes de transferir.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Query parameters

- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-usersidtransfer"></a>

### Transferir responsabilidades para outra pessoa

- **Method:** `POST`
- **Path:** `/users/{id}/transfer`
- **Tags:** Usuários

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientIds` (required)**: `array`, minItems: `1`, maxItems: `5000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`toUserId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`includeBoards`**: `boolean`, default: `true`
- **`includeTasks`**: `boolean`, default: `true`

<a id="scalar-example-26"></a>

**Generated example:**

```json
{
  "toUserId": "",
  "clientIds": [
    ""
  ],
  "departmentId": "",
  "includeBoards": true,
  "includeTasks": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clients"></a>

### Listar clientes do escritório

- **Method:** `GET`
- **Path:** `/clients`
- **Tags:** Clientes

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-clients"></a>

### Cadastrar cliente

- **Method:** `POST`
- **Path:** `/clients`
- **Tags:** Clientes

Respeita o limite de clientes do plano.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientUsers` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  **Any of:**
  - `object`, no additional properties
    - **`departmentIds` (required)**: `array`, minItems: `1`, maxItems: `200`

      **Items:**

      `string`, pattern: `^[cC][^\s-]{8,}$`
    - **`existingId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - `object`, no additional properties
    - **`departmentIds` (required)**: `array`, minItems: `1`, maxItems: `200`

      **Items:**

      `string`, pattern: `^[cC][^\s-]{8,}$`
    - **`email` (required)**: `string`, format: `email`
    - **`name` (required)**: `string`, minLength: `2`
    - **`password`**: `string`
    - **`phone`**: `string`
- **`codigo` (required)**: `string`, minLength: `1`
- **`departments` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`responsibleUserId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`estado` (required)**: `string`, possible values: `"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"`
- **`ibgeCityCode` (required)**: `integer`, minimum: `1`, maximum: `9999999`
- **`name` (required)**: `string`, minLength: `2`
- **`bairro`**: `string | null`
- **`caepf`**: `string | null`
- **`cei`**: `string | null`
- **`cep`**: `string | null`
- **`clientType`**: `string`, possible values: `"PF", "PJ"`, default: `"PJ"`
- **`cnpj`**: `string | null`
- **`complemento`**: `string | null`
- **`cpf`**: `string | null`
- **`inscricaoEstadual`**: `string | null`
- **`logradouro`**: `string | null`
- **`notes`**: `string | null`
- **`numero`**: `string | null`
- **`phone`**: `string | null`
- **`whatsapp`**: `string | null`

<a id="scalar-example-27"></a>

**Generated example:**

```json
{
  "name": "",
  "codigo": "",
  "clientType": "PJ",
  "cnpj": null,
  "cpf": null,
  "cei": null,
  "caepf": null,
  "inscricaoEstadual": null,
  "whatsapp": null,
  "phone": null,
  "notes": null,
  "cep": null,
  "estado": "AC",
  "ibgeCityCode": 1,
  "bairro": null,
  "logradouro": null,
  "numero": null,
  "complemento": null,
  "departments": [
    {
      "departmentId": "",
      "responsibleUserId": ""
    }
  ],
  "clientUsers": [
    {
      "existingId": "",
      "departmentIds": [
        ""
      ]
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientslookup-cnpjcnpj"></a>

### Buscar dados da empresa pelo CNPJ

- **Method:** `GET`
- **Path:** `/clients/lookup-cnpj/{cnpj}`
- **Tags:** Clientes

Preenche razão social e endereço no cadastro, com estado e cidade (código IBGE). Consulta a BrasilAPI e, se ela estiver fora, o CNPJ.ws. `ibgeCityCode: null` quando a cidade não foi reconhecida — escolher à mão. 502 quando os dois serviços estão fora.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`cnpj` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientssearch-users"></a>

### Buscar usuários do portal para vincular ao cliente

- **Method:** `GET`
- **Path:** `/clients/search-users`
- **Tags:** Clientes

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-clientsid"></a>

### Desativar cliente

- **Method:** `DELETE`
- **Path:** `/clients/{id}`
- **Tags:** Clientes

Sai das listas, o portal dele fica só para consulta (quem já tinha acesso vê o histórico, toda gravação responde 404) e nenhuma tarefa recorrente é mais gerada para ele. As tarefas abertas não mudam: `openTasks` diz quantas são. A partir daí nenhum aviso sai para o cliente e o que chegaria a ele (documento, guia, pedido, comentário, aprovação, tarefa nova) responde 409; concluir, desconsiderar, cancelar e aceitar documento continuam.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-clientsid"></a>

### Alterar cliente

- **Method:** `PATCH`
- **Path:** `/clients/{id}`
- **Tags:** Clientes

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientUsers` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  **Any of:**
  - `object`, no additional properties
    - **`departmentIds` (required)**: `array`, minItems: `1`, maxItems: `200`

      **Items:**

      `string`, pattern: `^[cC][^\s-]{8,}$`
    - **`existingId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - `object`, no additional properties
    - **`departmentIds` (required)**: `array`, minItems: `1`, maxItems: `200`

      **Items:**

      `string`, pattern: `^[cC][^\s-]{8,}$`
    - **`email` (required)**: `string`, format: `email`
    - **`name` (required)**: `string`, minLength: `2`
    - **`password`**: `string`
    - **`phone`**: `string`
- **`codigo` (required)**: `string`, minLength: `1`
- **`departments` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`responsibleUserId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`estado` (required)**: `string`, possible values: `"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"`
- **`ibgeCityCode` (required)**: `integer`, minimum: `1`, maximum: `9999999`
- **`name` (required)**: `string`, minLength: `2`
- **`bairro`**: `string | null`
- **`caepf`**: `string | null`
- **`cei`**: `string | null`
- **`cep`**: `string | null`
- **`clientType`**: `string`, possible values: `"PF", "PJ"`, default: `"PJ"`
- **`cnpj`**: `string | null`
- **`complemento`**: `string | null`
- **`cpf`**: `string | null`
- **`inscricaoEstadual`**: `string | null`
- **`logradouro`**: `string | null`
- **`notes`**: `string | null`
- **`numero`**: `string | null`
- **`phone`**: `string | null`
- **`whatsapp`**: `string | null`

<a id="scalar-example-28"></a>

**Generated example:**

```json
{
  "name": "",
  "codigo": "",
  "clientType": "PJ",
  "cnpj": null,
  "cpf": null,
  "cei": null,
  "caepf": null,
  "inscricaoEstadual": null,
  "whatsapp": null,
  "phone": null,
  "notes": null,
  "cep": null,
  "estado": "AC",
  "ibgeCityCode": 1,
  "bairro": null,
  "logradouro": null,
  "numero": null,
  "complemento": null,
  "departments": [
    {
      "departmentId": "",
      "responsibleUserId": ""
    }
  ],
  "clientUsers": [
    {
      "existingId": "",
      "departmentIds": [
        ""
      ]
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsidopen-items"></a>

### O que está em aberto com o cliente

- **Method:** `GET`
- **Path:** `/clients/{id}/open-items`
- **Tags:** Clientes

Para avisar antes de desativar: `tasks` (tarefas abertas), `unpaidGuides` (guias não pagas) e `requests` (solicitações sem resposta).

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-clientsidreactivate"></a>

### Reativar cliente

- **Method:** `POST`
- **Path:** `/clients/{id}/reactivate`
- **Tags:** Clientes

Volta a ficar ativo e o portal volta a aceitar envios, respostas e solicitações. Envia os convites ao portal que esperavam a reativação. Conta no limite de clientes do plano (422); responsável de departamento desativado ou código/CPF/CNPJ já em uso → 409.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsidusers"></a>

### Usuários do portal ligados ao cliente

- **Method:** `GET`
- **Path:** `/clients/{id}/users`
- **Tags:** Clientes

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsidassignments"></a>

### Departamentos que atendem o cliente e seus responsáveis

- **Method:** `GET`
- **Path:** `/clients/{id}/assignments`
- **Tags:** Clientes

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsimporttemplate"></a>

### Baixar modelo de importação de clientes

- **Method:** `GET`
- **Path:** `/clients/import/template`
- **Tags:** Clientes

Planilha .xlsx gerada para o escritório, com listas de departamentos/responsáveis. 409 sem departamento com alguém da equipe. Até 30 por hora por escritório.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-clientsimport"></a>

### Enviar planilha de importação de clientes (prévia)

- **Method:** `POST`
- **Path:** `/clients/import`
- **Tags:** Clientes

Lê o modelo do escritório e guarda a prévia: linhas prontas, ignoradas (cliente já existe) e com erro, com os problemas por linha. Nada é cadastrado aqui. Célula acima de 500 caracteres (Observações: 2.000) vira erro na linha. Planilha de outro escritório, modelo desatualizado, coluna faltando ou título de coluna acima de 500 caracteres → 422. Até 10 por hora por escritório; 503 com o Redis fora do ar.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Modelo .xlsx do Tramita, até 5 MB e 2.000 linhas

<a id="scalar-example-29"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsimport"></a>

### Histórico de importações de clientes

- **Method:** `GET`
- **Path:** `/clients/import`
- **Tags:** Clientes

As 50 mais recentes do escritório, com quem enviou e os totais.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-clientsimportidconfirm"></a>

### Confirmar importação

- **Method:** `POST`
- **Path:** `/clients/import/{id}/confirm`
- **Tags:** Clientes

Põe a prévia na fila; o worker cria os clientes. 409 se já confirmada ou vencida (24 h); 422 se o plano não comporta.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsimportiderrorsxlsx"></a>

### Baixar as linhas com erro da importação

- **Method:** `GET`
- **Path:** `/clients/import/{id}/errors.xlsx`
- **Tags:** Clientes

Planilha .xlsx com os cabeçalhos enviados e a coluna Erro, só com as linhas que não entram; todo valor como texto. 404 se não há linha com erro. Até 30 por hora por escritório.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-clientsimportid"></a>

### Prévia ou andamento de uma importação

- **Method:** `GET`
- **Path:** `/clients/import/{id}`
- **Tags:** Clientes

Totais, vagas livres no plano, se pode confirmar (e por que não) e os problemas por linha. Na fila ou rodando, só os totais (problemas vazios). 404 para importação de outro escritório.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-template-importstemplate"></a>

### Baixar modelo de importação de tarefas recorrentes e modelos de OS

- **Method:** `GET`
- **Path:** `/template-imports/template`
- **Tags:** Outros

Planilha .xlsx gerada para o escritório: abas Recorrentes, OS, Vencimento local e Documentos, com listas de departamentos e dos tipos do robô ativos (globais e do escritório). 409 sem departamento. Só o admin; até 30 por hora por escritório.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-template-imports"></a>

### Enviar planilha de tarefas recorrentes e modelos de OS (prévia)

- **Method:** `POST`
- **Path:** `/template-imports`
- **Tags:** Outros

Lê o modelo do escritório, aplica as mesmas regras da tela e guarda a prévia: por aba e linha, o que será criado, o que é pulado (nome já existe no escritório) e o que tem erro, e as próximas datas de cada tarefa recorrente por local. Nada é cadastrado aqui. Planilha de outro escritório, modelo desatualizado, aba ou coluna obrigatória faltando → 422. Coluna opcional faltando ou coluna fora do modelo viram aviso (não erro). Só o admin; até 10 por hora por escritório.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Modelo .xlsx do Tramita, até 5 MB

<a id="scalar-example-30"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-template-imports"></a>

### Histórico de importações de tarefas e OS

- **Method:** `GET`
- **Path:** `/template-imports`
- **Tags:** Outros

As 50 mais recentes do escritório, com quem enviou, quem confirmou e as contagens. Prévia com mais de 7 dias aparece como EXPIRED.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-template-importsidconfirm"></a>

### Confirmar importação de tarefas e OS

- **Method:** `POST`
- **Path:** `/template-imports/{id}/confirm`
- **Tags:** Outros

Tudo ou nada, numa transação com a trava do catálogo do escritório: revalida contra o banco de agora e cria as tarefas recorrentes (com vencimento local e documentos) e os modelos de OS pelas mesmas funções da tela, sem disparar aviso nem gerar tarefa. Se algo mudou desde a prévia (nome criado na tela, departamento apagado, tipo do robô desativado), grava a prévia atualizada e responde 409 para conferir de novo; datas e avisos não contam. 409 se já confirmada, com 7 dias ou mais, ou gravada por uma versão anterior do sistema (enviar a planilha de novo); 422 se a prévia tem erro ou nada a criar, ou se a transação estourou o tempo (nada gravado; dividir a planilha); 503 se não houve conexão livre para começar ou a transação falhou por outro motivo (nada gravado; tentar de novo). Fica na trilha de auditoria. Só o admin; até 10 por hora por escritório.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-template-importsid"></a>

### Prévia ou resultado de uma importação de tarefas e OS

- **Method:** `GET`
- **Path:** `/template-imports/{id}`
- **Tags:** Outros

Contagens, se pode confirmar, linhas por aba, problemas (aba, linha, coluna) e próximas datas; depois de importada, o que foi criado. Prévia gravada por uma versão anterior do sistema vem sem linhas, com canConfirm falso e o aviso para enviar a planilha de novo. 404 para importação de outro escritório.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-boards"></a>

### Listar processos

- **Method:** `GET`
- **Path:** `/boards`
- **Tags:** Processos

A equipe vê os do seu escopo; o cliente, os das empresas e departamentos a que tem acesso, ou só os da empresa em `clientId` (sem acesso a ela → 404).

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`responsibleUserId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`columnTitle`**: `string`
- **`overdue`**: `boolean`
- **`dueSoon`**: `boolean`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-boards"></a>

### Abrir processo

- **Method:** `POST`
- **Path:** `/boards`
- **Tags:** Processos

A partir de um modelo de processo: cria as colunas e as OS do modelo para o cliente. O Colaborador só abre processo ao aprovar uma solicitação.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`title` (required)**: `string`, minLength: `1`
- **`competence`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`description`**: `string`
- **`dueDate`**: `string`, format: `date-time`
- **`processTemplateId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`responsibleUserId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-31"></a>

**Generated example:**

```json
{
  "title": "",
  "description": "",
  "clientId": "",
  "processTemplateId": "",
  "competence": "",
  "responsibleUserId": "",
  "dueDate": "2026-01-15T12:00:00.000Z"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-boardsid"></a>

### Processo com colunas e tarefas

- **Method:** `GET`
- **Path:** `/boards/{id}`
- **Tags:** Processos

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-boardsid"></a>

### Alterar processo

- **Method:** `PATCH`
- **Path:** `/boards/{id}`
- **Tags:** Processos

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`description`**: `string`
- **`dueDate`**: `string | null`, format: `date-time`
- **`responsibleUserId`**: `string | null`, pattern: `^[cC][^\s-]{8,}$`
- **`title`**: `string`, minLength: `1`

<a id="scalar-example-32"></a>

**Generated example:**

```json
{
  "title": "",
  "description": "",
  "responsibleUserId": "",
  "dueDate": "2026-01-15T12:00:00.000Z"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-boardsidtaskssearch"></a>

### Buscar tarefas no processo

- **Method:** `GET`
- **Path:** `/boards/{id}/tasks/search`
- **Tags:** Processos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Query parameters

- **`q`**: `string`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`
- **`status`**: `string`, possible values: `"OPEN", "DONE", "DISREGARDED", "BLOCKED"`
- **`assigneeId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`dueBefore`**: `string`, format: `date-time`
- **`dueAfter`**: `string`, format: `date-time`
- **`competence`**: `string`, format: `date-time`
- **`targetBefore`**: `string`, format: `date-time`
- **`targetAfter`**: `string`, format: `date-time`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-columnscolumnidtasks"></a>

### Criar tarefa na coluna

- **Method:** `POST`
- **Path:** `/columns/{columnId}/tasks`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`columnId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`title` (required)**: `string`, minLength: `1`
- **`assigneeId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`description`**: `string`
- **`dueDate`**: `string`, format: `date-time`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`, default: `"MEDIUM"`
- **`tags`**: `array of string`, default: `[]`, maxItems: `50`

<a id="scalar-example-33"></a>

**Generated example:**

```json
{
  "title": "",
  "description": "",
  "priority": "MEDIUM",
  "assigneeId": "",
  "dueDate": "2026-01-15T12:00:00.000Z",
  "tags": [],
  "departmentId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-tasks"></a>

### Listar tarefas

- **Method:** `GET`
- **Path:** `/tasks`
- **Tags:** Tarefas

Minhas tarefas, do departamento ou do escritório, conforme o papel e os filtros.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`assigneeId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`status`**: `string`, possible values: `"OPEN", "STARTED", "DONE", "DISREGARDED", "BLOCKED"`
- **`recurringTemplateId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`dateFrom`**: `string`, format: `date-time`
- **`dateTo`**: `string`, format: `date-time`
- **`dateField`**: `string`, possible values: `"target", "effective", "period"`
- **`boardType`**: `string`, possible values: `"PROCESS", "RECURRING_SYSTEM", "SERVICE_SYSTEM"`
- **`scope`**: `string`, possible values: `"mine", "department", "all"`
- **`openOnly`**: `boolean`
- **`q`**: `string`
- **`taskId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`limit`**: `integer`, minimum: `1`, maximum: `500`
- **`cursor`**: `string`, pattern: `^[cC][^\s-]{8,}$`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksassume-bulk"></a>

### Assumir várias tarefas

- **Method:** `POST`
- **Path:** `/tasks/assume-bulk`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`fromUserId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-34"></a>

**Generated example:**

```json
{
  "fromUserId": "",
  "departmentId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidassume"></a>

### Assumir tarefa

- **Method:** `POST`
- **Path:** `/tasks/{id}/assume`
- **Tags:** Tarefas

Falha com 409 se outra pessoa assumiu antes (`expectedAssigneeId`).

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`expectedAssigneeId` (required)**: `string | null`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-35"></a>

**Generated example:**

```json
{
  "expectedAssigneeId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-tasksidmove"></a>

### Mover ou reordenar tarefa no quadro

- **Method:** `PATCH`
- **Path:** `/tasks/{id}/move`
- **Tags:** Tarefas

`position` é o índice na coluna de destino. Na mesma coluna só reordena (sem histórico nem aviso); entre colunas dispara a notificação de etapa para o cliente quando a tarefa é visível a ele. Coluna que desconsidera exige `reason` (5 a 500 caracteres, 422 sem ele). Tarefa desconsiderada só sai da coluna pelo admin (403 para os demais); se o status sai de desconsiderada, é reconsiderar: exige `reason` e não avisa o cliente. Reordenar dentro da mesma coluna continua livre.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`columnId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`position` (required)**: `integer`, minimum: `0`
- **`delayNote`**: `string`, maxLength: `500`
- **`delayReasonId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`processDelayNote`**: `string`, maxLength: `500`
- **`processDelayReasonId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`reason`**: `string`, maxLength: `500`

<a id="scalar-example-36"></a>

**Generated example:**

```json
{
  "columnId": "",
  "position": 0,
  "reason": "",
  "delayReasonId": "",
  "delayNote": "",
  "processDelayReasonId": "",
  "processDelayNote": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-tasksid"></a>

### Excluir tarefa

- **Method:** `DELETE`
- **Path:** `/tasks/{id}`
- **Tags:** Tarefas

Só tarefa sem histórico; com histórico, use Desconsiderar (409). Fica na trilha de auditoria com a cópia da tarefa.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-tasksid"></a>

### Alterar tarefa

- **Method:** `PATCH`
- **Path:** `/tasks/{id}`
- **Tags:** Tarefas

Título, prazo, prioridade, status, responsável (pode ser de outro departamento) e visibilidade para o cliente. `status: DISREGARDED` exige `reason` (5 a 500 caracteres, 422 sem ele); fica no histórico e na trilha de auditoria. Tirar o status de desconsiderada é reconsiderar: só o admin (403) e com `reason` (422 sem ele), sem aviso ao cliente.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`assigneeId`**: `string | null`, pattern: `^[cC][^\s-]{8,}$`
- **`competence`**: `string | null`, format: `date-time`
- **`delayNote`**: `string`, maxLength: `500`
- **`delayReasonId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`description`**: `string`
- **`dueDate`**: `string | null`, format: `date-time`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`
- **`processDelayNote`**: `string`, maxLength: `500`
- **`processDelayReasonId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`reason`**: `string`, maxLength: `500`
- **`status`**: `string`, possible values: `"OPEN", "STARTED", "DONE", "DISREGARDED", "BLOCKED"`
- **`tags`**: `array of string`, maxItems: `50`
- **`targetDate`**: `string | null`, format: `date-time`
- **`title`**: `string`, minLength: `1`
- **`visibleToClient`**: `boolean`

<a id="scalar-example-37"></a>

**Generated example:**

```json
{
  "title": "",
  "description": "",
  "priority": "LOW",
  "status": "OPEN",
  "assigneeId": "",
  "dueDate": "2026-01-15T12:00:00.000Z",
  "tags": [
    ""
  ],
  "departmentId": "",
  "visibleToClient": true,
  "targetDate": "2026-01-15T12:00:00.000Z",
  "competence": "2026-01-15T12:00:00.000Z",
  "reason": "",
  "delayReasonId": "",
  "delayNote": "",
  "processDelayReasonId": "",
  "processDelayNote": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidreconsider"></a>

### Reconsiderar tarefa desconsiderada

- **Method:** `POST`
- **Path:** `/tasks/{id}/reconsider`
- **Tags:** Tarefas

Volta a tarefa para o status e a coluna que tinha antes de ser desconsiderada (coluna apagada: primeira coluna de status aberto, senão a primeira). Exige `reason` (5 a 500 caracteres, 422 sem ele); 422 se a tarefa não está desconsiderada. Fica no histórico e na trilha de auditoria; o cliente não é avisado.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`reason`**: `string`, maxLength: `500`

<a id="scalar-example-38"></a>

**Generated example:**

```json
{
  "reason": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-tasksidhistory"></a>

### Histórico da tarefa

- **Method:** `GET`
- **Path:** `/tasks/{id}/history`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-tasksidactions"></a>

### O que a tela da tarefa pode oferecer

- **Method:** `GET`
- **Path:** `/tasks/{id}/actions`
- **Tags:** Tarefas

`canDelete` (admin ou gerente, tarefa sem histórico) e `canReconsider` (admin, tarefa desconsiderada). `clientDeactivated`: nada mais sai para o cliente desta tarefa.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidmodel-updatepreview"></a>

### Prévia de atualizar uma tarefa pelo modelo

- **Method:** `POST`
- **Path:** `/tasks/{id}/model-update/preview`
- **Tags:** Tarefas

A mesma resposta da prévia por recorrência, só com esta tarefa. Nada é gravado.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`overwriteText`**: `boolean`, default: `false`

<a id="scalar-example-39"></a>

**Generated example:**

```json
{
  "overwriteText": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidmodel-update"></a>

### Atualizar uma tarefa pelo modelo

- **Method:** `POST`
- **Path:** `/tasks/{id}/model-update`
- **Tags:** Tarefas

Feito na hora. Sem movimentação, a tarefa é gerada de novo. Com movimentação, `movedAction` decide: `ADJUST` muda a própria tarefa; `REPLACE` desconsidera (com `reason`) e gera outra no lugar, na mesma transação. `planHash` diferente do atual → 409. Responde `result` e o `taskId` que passa a valer.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`movedAction` (required)**: `string`, possible values: `"ADJUST", "REPLACE", "KEEP"`
- **`planHash` (required)**: `string`, minLength: `64`, maxLength: `64`
- **`notifyClients`**: `boolean`, default: `false`
- **`overwriteText`**: `boolean`, default: `false`
- **`reason`**: `string`, maxLength: `500`

<a id="scalar-example-40"></a>

**Generated example:**

```json
{
  "overwriteText": false,
  "planHash": "",
  "movedAction": "ADJUST",
  "reason": "",
  "notifyClients": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-taskstaskidcomments"></a>

### Comentários da tarefa

- **Method:** `GET`
- **Path:** `/tasks/{taskId}/comments`
- **Tags:** Tarefas

O cliente não recebe os comentários internos.

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-taskstaskidcomments"></a>

### Comentar na tarefa

- **Method:** `POST`
- **Path:** `/tasks/{taskId}/comments`
- **Tags:** Tarefas

`isInternal: true` deixa o comentário só para a equipe (ignorado quando quem escreve é o cliente).

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`content` (required)**: `string`, minLength: `1`, maxLength: `4000`
- **`isInternal`**: `boolean`

<a id="scalar-example-41"></a>

**Generated example:**

```json
{
  "content": "",
  "isInternal": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-commentsid"></a>

### Apagar comentário

- **Method:** `DELETE`
- **Path:** `/comments/{id}`
- **Tags:** Comentários

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-notificationsconfig"></a>

### Configuração de WhatsApp e e-mail do escritório

- **Method:** `GET`
- **Path:** `/notifications/config`
- **Tags:** Notificações

Tokens e senhas nunca voltam na resposta.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-notificationsconfig"></a>

### Alterar configuração de WhatsApp e e-mail

- **Method:** `PATCH`
- **Path:** `/notifications/config`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`approvalChangesRequested`**: `boolean`
- **`approvalRequested`**: `boolean`
- **`commentAdded`**: `boolean`
- **`documentRejected`**: `boolean`
- **`dueReminder`**: `boolean`
- **`emailEnabled`**: `boolean`
- **`lateClosureThresholdDays`**: `integer`, minimum: `0`, maximum: `90`
- **`maximizebotToken`**: `string | null`, maxLength: `2000`

  Token do MaximizeBot. Omitir ou enviar em branco mantém o salvo; null remove.
- **`protocolCreated`**: `boolean`
- **`protocolWarningDays`**: `integer`, minimum: `0`, maximum: `90`
- **`recurringGenerationFailed`**: `boolean`
- **`requestApproved`**: `boolean`
- **`requestCancelled`**: `boolean`
- **`requestCommentAdded`**: `boolean`
- **`requestCreated`**: `boolean`
- **`requestNeedsInfo`**: `boolean`
- **`requestRejected`**: `boolean`
- **`saveOnTicket`**: `boolean`
- **`slaDigestEnabled`**: `boolean`
- **`slaDueCriticalDays`**: `integer`, minimum: `0`, maximum: `90`
- **`slaTargetWarningDays`**: `integer`, minimum: `0`, maximum: `90`
- **`startChatbot`**: `boolean`
- **`taskAssumed`**: `boolean`
- **`taskBlocked`**: `boolean`
- **`taskCompleted`**: `boolean`
- **`taskCreated`**: `boolean`
- **`taskMoved`**: `boolean`
- **`whatsappEnabled`**: `boolean`

<a id="scalar-example-42"></a>

**Generated example:**

```json
{
  "whatsappEnabled": true,
  "emailEnabled": true,
  "taskCreated": true,
  "taskMoved": true,
  "taskCompleted": true,
  "commentAdded": true,
  "slaTargetWarningDays": 0,
  "slaDueCriticalDays": 0,
  "slaDigestEnabled": true,
  "lateClosureThresholdDays": 0,
  "requestCreated": true,
  "requestApproved": true,
  "requestRejected": true,
  "requestNeedsInfo": true,
  "requestCommentAdded": true,
  "requestCancelled": true,
  "protocolCreated": true,
  "taskAssumed": true,
  "approvalRequested": true,
  "approvalChangesRequested": true,
  "dueReminder": true,
  "protocolWarningDays": 0,
  "taskBlocked": true,
  "recurringGenerationFailed": true,
  "documentRejected": true,
  "maximizebotToken": "",
  "saveOnTicket": true,
  "startChatbot": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsconfigtest-whatsapp"></a>

### Enviar WhatsApp de teste

- **Method:** `POST`
- **Path:** `/notifications/config/test-whatsapp`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`number` (required)**: `string`, minLength: `10`

<a id="scalar-example-43"></a>

**Generated example:**

```json
{
  "number": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsconfigtest-email"></a>

### Enviar e-mail de teste

- **Method:** `POST`
- **Path:** `/notifications/config/test-email`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`to` (required)**: `string`, format: `email`

<a id="scalar-example-44"></a>

**Generated example:**

```json
{
  "to": "hello@example.com"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationstemplatespreview"></a>

### Pré-visualizar mensagem com as variáveis preenchidas

- **Method:** `POST`
- **Path:** `/notifications/templates/preview`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`channel` (required)**: `string`, possible values: `"WHATSAPP", "EMAIL"`
- **`event` (required)**: `string`, possible values: `"TASK_CREATED", "RECURRING_TASKS_CREATED", "RECURRING_TASKS_ADJUSTED", "RECURRING_TASKS_COMPLETED", "TASK_MOVED", "TASK_COMPLETED", "TASK_COMMENT_ADDED", "TASK_BLOCKED", "REQUEST_CREATED", "REQUEST_APPROVED", "REQUEST_REJECTED", "RECURRING_GENERATION_FAILED", "DOCUMENT_REJECTED", "SLA_DIGEST", "REQUEST_NEEDS_INFO", "REQUEST_COMMENT_ADDED", "REQUEST_CANCELLED", "PROTOCOL_CREATED", "PROTOCOL_UPDATED", "TASK_ASSUMED", "APPROVAL_REQUESTED", "APPROVAL_CHANGES_REQUESTED", "DUE_REMINDER"`
- **`body`**: `string`

<a id="scalar-example-45"></a>

**Generated example:**

```json
{
  "event": "TASK_CREATED",
  "channel": "WHATSAPP",
  "body": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-notificationstemplateseventchannel"></a>

### Mensagem usada no evento e canal

- **Method:** `GET`
- **Path:** `/notifications/templates/{event}/{channel}`
- **Tags:** Notificações

A personalizada do escritório ou, sem ela, a padrão do sistema. `variables` lista os campos que esse aviso preenche no envio.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`event` (required)**: `string`
- **`channel` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-put-notificationstemplateseventchannel"></a>

### Personalizar mensagem do evento e canal

- **Method:** `PUT`
- **Path:** `/notifications/templates/{event}/{channel}`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`event` (required)**: `string`
- **`channel` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`body` (required)**: `string`, minLength: `1`
- **`subject`**: `string`

<a id="scalar-example-46"></a>

**Generated example:**

```json
{
  "subject": "",
  "body": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-notificationstemplateseventchannel"></a>

### Voltar à mensagem padrão

- **Method:** `DELETE`
- **Path:** `/notifications/templates/{event}/{channel}`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`event` (required)**: `string`
- **`channel` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsconfigsla-sound"></a>

### Enviar som de alerta de prazo personalizado

- **Method:** `POST`
- **Path:** `/notifications/config/sla-sound`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  MP3 ou WAV de até 500 KB.

<a id="scalar-example-47"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-notificationsconfigsla-sound"></a>

### Voltar ao som de alerta padrão

- **Method:** `DELETE`
- **Path:** `/notifications/config/sla-sound`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-notificationslogs"></a>

### Mensagens enviadas aos clientes

- **Method:** `GET`
- **Path:** `/notifications/logs`
- **Tags:** Notificações

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`page`**: `integer`, default: `1`, minimum: `1`
- **`limit`**: `integer`, default: `50`, minimum: `1`, maximum: `100`
- **`status`**: `string`, possible values: `"PENDING", "SENT", "FAILED"`
- **`channel`**: `string`, possible values: `"WHATSAPP", "EMAIL", "PUSH"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalclients"></a>

### Empresas que posso acompanhar

- **Method:** `GET`
- **Path:** `/portal/clients`
- **Tags:** Portal do cliente

Portal: um usuário pode acompanhar mais de uma empresa. `closed: true` = desativada pelo escritório: só as leituras respondem, toda gravação responde 404. As ativas vêm antes.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portaloffice"></a>

### Nome e logo do escritório

- **Method:** `GET`
- **Path:** `/portal/office`
- **Tags:** Portal do cliente

`{ name, logoUrl }`; `logoUrl` é um link temporário, ou nulo quando o escritório não enviou logo.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portaltaskstaskidhistory"></a>

### Andamento da tarefa (versão do cliente)

- **Method:** `GET`
- **Path:** `/portal/tasks/{taskId}/history`
- **Tags:** Portal do cliente

Só os eventos que fazem sentido para o cliente.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portaltaskstaskiddocuments"></a>

### Documentos pedidos e entregues na tarefa, e as aprovações dela

- **Method:** `GET`
- **Path:** `/portal/tasks/{taskId}/documents`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portaltaskstaskiddocumentsrequestsreqidupload"></a>

### Enviar documento pedido pelo escritório

- **Method:** `POST`
- **Path:** `/portal/tasks/{taskId}/documents/requests/{reqId}/upload`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`
- **`reqId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-48"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portaldepartments"></a>

### Departamentos que posso acompanhar

- **Method:** `GET`
- **Path:** `/portal/departments`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalservices"></a>

### Serviços que posso solicitar

- **Method:** `GET`
- **Path:** `/portal/services`
- **Tags:** Portal do cliente

404 para empresa desativada pelo escritório.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portalrequests"></a>

### Solicitar serviço ao escritório

- **Method:** `POST`
- **Path:** `/portal/requests`
- **Tags:** Portal do cliente

Com `idempotencyKey`, repetir o mesmo envio devolve a solicitação já criada; se o conteúdo mudou, responde 409.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`title` (required)**: `string`, minLength: `1`
- **`competence`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`description`**: `string`
- **`idempotencyKey`**: `string`, pattern: `^[A-Za-z0-9-]{16,64}$`
- **`osModelId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`processTemplateId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-49"></a>

**Generated example:**

```json
{
  "clientId": "",
  "title": "",
  "description": "",
  "departmentId": "",
  "processTemplateId": "",
  "osModelId": "",
  "competence": "",
  "idempotencyKey": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalrequests"></a>

### Minhas solicitações

- **Method:** `GET`
- **Path:** `/portal/requests`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalrequestsid"></a>

### Detalhe da solicitação

- **Method:** `GET`
- **Path:** `/portal/requests/{id}`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-portalrequestsidcancel"></a>

### Cancelar solicitação ainda não analisada

- **Method:** `PATCH`
- **Path:** `/portal/requests/{id}/cancel`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portalrequestsidattachments"></a>

### Anexar arquivo à solicitação

- **Method:** `POST`
- **Path:** `/portal/requests/{id}/attachments`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-50"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalhome"></a>

### Início do portal

- **Method:** `GET`
- **Path:** `/portal/home`
- **Tags:** Portal do cliente

Pendências da empresa escolhida. `todo` junta guias a pagar, documentos a enviar e aprovações por vencimento, com o link de cada uma; `newDocuments` traz os recebidos ainda não abertos. Empresa desativada: nada em `todo`.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId` (required)**: `string`, minLength: `1`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalconversations"></a>

### Conversas da empresa escolhida

- **Method:** `GET`
- **Path:** `/portal/conversations`
- **Tags:** Portal do cliente

Tarefas e solicitações com mensagem, da mais recente para a mais antiga (até 100; `hasMore` avisa que há mais). `taskId` ou `requestId` inclui uma conversa ainda sem mensagem.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId` (required)**: `string`, minLength: `1`
- **`taskId`**: `string`, minLength: `1`
- **`requestId`**: `string`, minLength: `1`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portaldocument-requestsmonths"></a>

### Meses com documentos pedidos

- **Method:** `GET`
- **Path:** `/portal/document-requests/months`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId` (required)**: `string`, minLength: `1`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portaldocument-requests"></a>

### Documentos pedidos no mês ("Enviar documentos")

- **Method:** `GET`
- **Path:** `/portal/document-requests`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId` (required)**: `string`, minLength: `1`
- **`competence` (required)**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portaltaskstaskiddocumentsrequestsreqidnot-applicable"></a>

### Avisar que o documento pedido não se aplica

- **Method:** `POST`
- **Path:** `/portal/tasks/{taskId}/documents/requests/{reqId}/not-applicable`
- **Tags:** Portal do cliente

409 quando o documento já foi enviado ou resolvido, ou quando o escritório já concluiu ou desconsiderou a tarefa.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`
- **`reqId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-portaltaskstaskiddocumentsrequestsreqidnot-applicable"></a>

### Desfazer o "não se aplica"

- **Method:** `DELETE`
- **Path:** `/portal/tasks/{taskId}/documents/requests/{reqId}/not-applicable`
- **Tags:** Portal do cliente

409 quando o escritório já concluiu ou desconsiderou a tarefa.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`
- **`reqId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-portaltaskstaskiddocumentsrequestsreqidfile"></a>

### Remover o arquivo enviado

- **Method:** `DELETE`
- **Path:** `/portal/tasks/{taskId}/documents/requests/{reqId}/file`
- **Tags:** Portal do cliente

O cliente tira um arquivo mandado por engano enquanto o escritório não começou a conferir: o pedido volta a Pendente, o arquivo fica guardado como removido pelo cliente e o histórico registra. 409 quando o documento foi aprovado, a tarefa está Iniciado (ou encerrada) ou foi assumida por alguém; 409 sem arquivo enviado.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`
- **`reqId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalprotocols"></a>

### Guias e protocolos da empresa

- **Method:** `GET`
- **Path:** `/portal/protocols`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId` (required)**: `string`, minLength: `1`
- **`status`**: `string`, possible values: `"SENT", "VIEWED", "DOWNLOADED", "EXPIRED"`
- **`search`**: `string`
- **`competence`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`departmentId`**: `string`
- **`dueFrom`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`dueTo`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`paymentStatus`**: `string`, possible values: `"unpaid", "paid"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portalprotocolsidpay"></a>

### Informar pagamento da guia

- **Method:** `POST`
- **Path:** `/portal/protocols/{id}/pay`
- **Tags:** Portal do cliente

JSON `{ amount }`, ou multipart com `amount` antes do comprovante (opcional).

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`amount` (required)**: `string`, minLength: `1`

<a id="scalar-example-51"></a>

**Generated example:**

```json
{
  "amount": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-portalprotocolsidpay"></a>

### Desfazer o pagamento informado

- **Method:** `DELETE`
- **Path:** `/portal/protocols/{id}/pay`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalprotocolsid"></a>

### Abrir protocolo

- **Method:** `GET`
- **Path:** `/portal/protocols/{id}`
- **Tags:** Portal do cliente

Registra que o cliente visualizou. `conversationTaskId` diz em qual conversa falar sobre o documento (nulo quando o cliente não vê a tarefa).

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-portalprotocolsiddownload"></a>

### Baixar arquivo do protocolo

- **Method:** `GET`
- **Path:** `/portal/protocols/{id}/download`
- **Tags:** Portal do cliente

Registra o download e devolve um link temporário.

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-streamticket"></a>

### Ticket para abrir um canal em tempo real

- **Method:** `POST`
- **Path:** `/stream/ticket`
- **Tags:** Tempo real

O `EventSource` do navegador não manda header; o ticket vai na URL do canal.

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-notificationsstream"></a>

### Avisos do sino em tempo real

- **Method:** `GET`
- **Path:** `/notifications/stream`
- **Tags:** Notificações

Server-Sent Events. Sem header de token: use `?ticket=` obtido em POST /stream/ticket (uso único, 30 s).

**Quem pode:** quem tem a credencial própria da rota (veja Autenticação)

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **streamTicket**: API key in query `ticket`

  Ticket de uso único de POST /stream/ticket (30 s)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-boardsidstream"></a>

### Mudanças no processo em tempo real

- **Method:** `GET`
- **Path:** `/boards/{id}/stream`
- **Tags:** Processos

Server-Sent Events. Sem header de token: use `?ticket=` obtido em POST /stream/ticket (uso único, 30 s). O cliente recebe só o aviso de que algo mudou, sem o conteúdo.

**Quem pode:** quem tem a credencial própria da rota (veja Autenticação)

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **streamTicket**: API key in query `ticket`

  Ticket de uso único de POST /stream/ticket (30 s)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidattachments"></a>

### Anexar arquivo à tarefa

- **Method:** `POST`
- **Path:** `/tasks/{id}/attachments`
- **Tags:** Tarefas

PDF, imagem e documentos de escritório; o conteúdo precisa bater com a extensão.

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-52"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-tasksidattachments"></a>

### Anexos da tarefa

- **Method:** `GET`
- **Path:** `/tasks/{id}/attachments`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-tasksidattachmentsattachmentid"></a>

### Apagar anexo

- **Method:** `DELETE`
- **Path:** `/tasks/{id}/attachments/{attachmentId}`
- **Tags:** Tarefas

Recusado quando o arquivo está ligado a um documento ou protocolo.

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`attachmentId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-tasksiddocuments"></a>

### Documentos pedidos e entregues da tarefa

- **Method:** `GET`
- **Path:** `/tasks/{id}/documents`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksiddocumentsrequests"></a>

### Pedir documento ao cliente

- **Method:** `POST`
- **Path:** `/tasks/{id}/documents/requests`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name` (required)**: `string`, minLength: `1`

<a id="scalar-example-53"></a>

**Generated example:**

```json
{
  "name": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksiddocumentsdeliveries"></a>

### Prever documento a entregar ao cliente

- **Method:** `POST`
- **Path:** `/tasks/{id}/documents/deliveries`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name` (required)**: `string`, minLength: `1`
- **`requiresPayment`**: `boolean`, default: `false`

<a id="scalar-example-54"></a>

**Generated example:**

```json
{
  "name": "",
  "requiresPayment": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-tasksiddocumentsrequestsreqid"></a>

### Aprovar ou recusar documento enviado pelo cliente

- **Method:** `PATCH`
- **Path:** `/tasks/{id}/documents/requests/{reqId}`
- **Tags:** Tarefas

Envie `attachmentId` (o arquivo que a pessoa viu): se o cliente trocou ou removeu o arquivo nesse meio-tempo, responde 409 e nada muda.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`reqId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`decision` (required)**: `string`, possible values: `"APPROVED", "REJECTED"`
- **`attachmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`rejectionReason`**: `string`, minLength: `1`

<a id="scalar-example-55"></a>

**Generated example:**

```json
{
  "decision": "APPROVED",
  "rejectionReason": "",
  "attachmentId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksiddocumentsdeliveriesreqidupload"></a>

### Enviar documento ao cliente

- **Method:** `POST`
- **Path:** `/tasks/{id}/documents/deliveries/{reqId}/upload`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`reqId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-56"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksiddocumentsdeliveriesreqidcheck"></a>

### Conferir arquivo antes de entregar

- **Method:** `POST`
- **Path:** `/tasks/{id}/documents/deliveries/{reqId}/check`
- **Tags:** Tarefas

Lê o arquivo e avisa se não parece ser o documento esperado; não salva nada.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`reqId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-57"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksiddocumentsrequestsreqidupload"></a>

### Anexar pelo escritório documento pedido ao cliente

- **Method:** `POST`
- **Path:** `/tasks/{id}/documents/requests/{reqId}/upload`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`reqId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-58"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-requestsstream"></a>

### Novas solicitações em tempo real

- **Method:** `GET`
- **Path:** `/requests/stream`
- **Tags:** Solicitações

Server-Sent Events. Sem header de token: use `?ticket=` obtido em POST /stream/ticket (uso único, 30 s).

**Quem pode:** quem tem a credencial própria da rota (veja Autenticação)

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **streamTicket**: API key in query `ticket`

  Ticket de uso único de POST /stream/ticket (30 s)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-requests"></a>

### Solicitações dos clientes

- **Method:** `GET`
- **Path:** `/requests`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`status`**: `string`, possible values: `"PENDING", "APPROVED", "REJECTED", "CANCELLED", "NEEDS_INFO"`
- **`scope`**: `string`, possible values: `"mine", "department", "all"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-requestspending-count"></a>

### Quantas solicitações aguardam análise

- **Method:** `GET`
- **Path:** `/requests/pending-count`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-requestsid"></a>

### Detalhe da solicitação

- **Method:** `GET`
- **Path:** `/requests/{id}`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-requestsidapprove"></a>

### Aceitar solicitação

- **Method:** `POST`
- **Path:** `/requests/{id}/approve`
- **Tags:** Solicitações

Abre o processo ou a OS do serviço pedido.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

**Any of:**

- `object`, no additional properties
  - **`boardId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`columnId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`mode` (required)**: `string`, possible values: `"EXISTING_BOARD"`
  - **`dependsOnTaskIds`**: `array`, maxItems: `50`

    **Items:**

    `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`osModelId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- `object`, no additional properties
  - **`mode` (required)**: `string`, possible values: `"NEW_BOARD"`
- `object`, no additional properties
  - **`mode` (required)**: `string`, possible values: `"OS"`
  - **`osModelId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-59"></a>

**Generated example:**

```json
{
  "mode": "EXISTING_BOARD",
  "boardId": "",
  "columnId": "",
  "osModelId": "",
  "dependsOnTaskIds": [
    ""
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-requestsidreject"></a>

### Recusar solicitação

- **Method:** `POST`
- **Path:** `/requests/{id}/reject`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`reason`**: `string`

<a id="scalar-example-60"></a>

**Generated example:**

```json
{
  "reason": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-requestsidneeds-info"></a>

### Pedir mais informações ao cliente

- **Method:** `POST`
- **Path:** `/requests/{id}/needs-info`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`comment` (required)**: `string`, minLength: `1`, maxLength: `4000`

<a id="scalar-example-61"></a>

**Generated example:**

```json
{
  "comment": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-requestsidcancel"></a>

### Cancelar solicitação já aceita

- **Method:** `POST`
- **Path:** `/requests/{id}/cancel`
- **Tags:** Solicitações

Desconsidera a tarefa da solicitação com o mesmo motivo (histórico e trilha de auditoria). Só se a tarefa não teve movimentação; tarefa já desconsiderada → 409.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`reason` (required)**: `string`, minLength: `1`, maxLength: `4000`

<a id="scalar-example-62"></a>

**Generated example:**

```json
{
  "reason": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-requestsrequestidcomments"></a>

### Conversa da solicitação

- **Method:** `GET`
- **Path:** `/requests/{requestId}/comments`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`requestId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-requestsrequestidcomments"></a>

### Escrever na conversa da solicitação

- **Method:** `POST`
- **Path:** `/requests/{requestId}/comments`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`requestId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`content` (required)**: `string`, minLength: `1`, maxLength: `4000`

<a id="scalar-example-63"></a>

**Generated example:**

```json
{
  "content": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-request-commentsid"></a>

### Apagar mensagem da solicitação

- **Method:** `DELETE`
- **Path:** `/request-comments/{id}`
- **Tags:** Solicitações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-taskstaskidprotocols"></a>

### Registrar protocolo na tarefa

- **Method:** `POST`
- **Path:** `/tasks/{taskId}/protocols`
- **Tags:** Tarefas

Guia, recibo ou comprovante entregue ao cliente, a partir de um anexo da tarefa.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`title` (required)**: `string`, minLength: `1`
- **`amount`**: `string`
- **`attachmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`content`**: `string`, minLength: `1`
- **`dueDate`**: `string`, format: `date-time`
- **`requiresPayment`**: `boolean`, default: `false`

<a id="scalar-example-64"></a>

**Generated example:**

```json
{
  "title": "",
  "dueDate": "2026-01-15T12:00:00.000Z",
  "attachmentId": "",
  "content": "",
  "requiresPayment": false,
  "amount": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-taskstaskidprotocols"></a>

### Protocolos da tarefa

- **Method:** `GET`
- **Path:** `/tasks/{taskId}/protocols`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`taskId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-protocolssummary"></a>

### Resumo dos protocolos: vistos, baixados, pendentes

- **Method:** `GET`
- **Path:** `/protocols/summary`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-protocolsunpaidsummary"></a>

### Resumo das guias não pagas

- **Method:** `GET`
- **Path:** `/protocols/unpaid/summary`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-protocolsunpaid"></a>

### Guias não pagas

- **Method:** `GET`
- **Path:** `/protocols/unpaid`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`dueMonth`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`situation`**: `string`, possible values: `"overdue", "upcoming", "paid"`
- **`scope`**: `string`, possible values: `"mine", "department", "all"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-protocols"></a>

### Listar protocolos

- **Method:** `GET`
- **Path:** `/protocols`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`status`**: `string`, possible values: `"SENT", "VIEWED", "DOWNLOADED", "EXPIRED"`
- **`clientId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`from`**: `string`, format: `date-time`
- **`to`**: `string`, format: `date-time`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-protocolsid"></a>

### Detalhe do protocolo

- **Method:** `GET`
- **Path:** `/protocols/{id}`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-protocolsidreplace"></a>

### Trocar o arquivo do protocolo

- **Method:** `POST`
- **Path:** `/protocols/{id}/replace`
- **Tags:** Protocolos

Avisa o cliente ("Documento atualizado") no sino e pelos canais ligados.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.

<a id="scalar-example-65"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-protocolsidpayment"></a>

### Atualizar pagamento da guia

- **Method:** `PATCH`
- **Path:** `/protocols/{id}/payment`
- **Tags:** Protocolos

Corrige o valor ou o vencimento. Se algo mudou de fato, avisa o cliente ("Documento atualizado") no sino e pelos canais ligados.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`amount`**: `string`
- **`dueDate`**: `string`

<a id="scalar-example-66"></a>

**Generated example:**

```json
{
  "amount": "",
  "dueDate": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-protocolsidcancel"></a>

### Cancelar protocolo

- **Method:** `POST`
- **Path:** `/protocols/{id}/cancel`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`reason` (required)**: `string`, minLength: `3`

<a id="scalar-example-67"></a>

**Generated example:**

```json
{
  "reason": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-protocolsidreceipt"></a>

### Recibo do protocolo em PDF

- **Method:** `GET`
- **Path:** `/protocols/{id}/receipt`
- **Tags:** Protocolos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-dashboardmetrics"></a>

### Números do painel: tarefas abertas, atrasadas, concluídas

- **Method:** `GET`
- **Path:** `/dashboard/metrics`
- **Tags:** Dashboard

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-dashboardteam-members"></a>

### Pessoas para filtrar o painel

- **Method:** `GET`
- **Path:** `/dashboard/team-members`
- **Tags:** Dashboard

O Gerente recebe as pessoas dos departamentos dele.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-dashboardproductivity"></a>

### Produtividade da equipe no período

- **Method:** `GET`
- **Path:** `/dashboard/productivity`
- **Tags:** Dashboard

O Gerente recebe os números dos departamentos dele; o Colaborador, só os próprios.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`from` (required)**: `string`, format: `date-time`
- **`to` (required)**: `string`, format: `date-time`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`userId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`boardType`**: `string`, possible values: `"PROCESS", "RECURRING_SYSTEM", "SERVICE_SYSTEM"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-departments"></a>

### Listar departamentos

- **Method:** `GET`
- **Path:** `/departments`
- **Tags:** Departamentos

Com `withCounts=true` (só Admin), cada departamento traz `peopleCount` (pessoas ativas) e `clientsCount` (clientes ativos atendidos).

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`withCounts`**: `string`, possible values: `"true", "false"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-departments"></a>

### Criar departamento

- **Method:** `POST`
- **Path:** `/departments`
- **Tags:** Departamentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name` (required)**: `string`, minLength: `1`

<a id="scalar-example-68"></a>

**Generated example:**

```json
{
  "name": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-departmentsid"></a>

### Alterar departamento

- **Method:** `PATCH`
- **Path:** `/departments/{id}`
- **Tags:** Departamentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name`**: `string`, minLength: `1`

<a id="scalar-example-69"></a>

**Generated example:**

```json
{
  "name": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-departmentsid"></a>

### Remover departamento

- **Method:** `DELETE`
- **Path:** `/departments/{id}`
- **Tags:** Departamentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-holidays"></a>

### Listar feriados

- **Method:** `GET`
- **Path:** `/holidays`
- **Tags:** Feriados

Os mesmos para todo o sistema; contam no prazo em dias úteis.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`year`**: `integer`, minimum: `2000`, maximum: `2100`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-holidays"></a>

### Cadastrar feriado

- **Method:** `POST`
- **Path:** `/holidays`
- **Tags:** Feriados

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`date` (required)**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`name` (required)**: `string`, minLength: `2`, maxLength: `80`

<a id="scalar-example-70"></a>

**Generated example:**

```json
{
  "date": "",
  "name": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-holidaysdays"></a>

### Dias de feriado num intervalo

- **Method:** `GET`
- **Path:** `/holidays/days`
- **Tags:** Feriados

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`from` (required)**: `integer`, minimum: `2000`, maximum: `2100`
- **`to` (required)**: `integer`, minimum: `2000`, maximum: `2100`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-holidaysid"></a>

### Remover feriado

- **Method:** `DELETE`
- **Path:** `/holidays/{id}`
- **Tags:** Feriados

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-municipalities"></a>

### Cidades de um estado (IBGE)

- **Method:** `GET`
- **Path:** `/municipalities`
- **Tags:** Municípios

Código IBGE e nome, em ordem alfabética. Usado no cadastro do cliente e nas exceções de vencimento.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`uf` (required)**: `string`, possible values: `"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-os-models"></a>

### Listar modelos de OS

- **Method:** `GET`
- **Path:** `/os-models`
- **Tags:** Modelos de OS

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`usage`**: `string`, possible values: `"standalone", "process"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-os-models"></a>

### Criar modelo de OS

- **Method:** `POST`
- **Path:** `/os-models`
- **Tags:** Modelos de OS

Departamento, prazo interno em dias úteis, documentos pedidos e entregues.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`name` (required)**: `string`, minLength: `1`, maxLength: `120`
- **`autoCompleteOnAllDelivered`**: `boolean`, default: `false`
- **`deadlineBusinessDays`**: `integer | null`, minimum: `1`, maximum: `365`
- **`description`**: `string | null`, maxLength: `2000`
- **`documentDeliveries`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`
  - **`obligationTypeId`**: `string | null`, pattern: `^[cC][^\s-]{8,}$`
  - **`requiresPayment`**: `boolean`, default: `false`
- **`documentRequests`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`
- **`isActive`**: `boolean`, default: `true`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`, default: `"MEDIUM"`
- **`requiresCompetence`**: `boolean`, default: `false`
- **`usableInProcess`**: `boolean`, default: `false`
- **`usableStandalone`**: `boolean`, default: `true`
- **`visibleToClient`**: `boolean`, default: `true`

<a id="scalar-example-71"></a>

**Generated example:**

```json
{
  "name": "",
  "description": "",
  "departmentId": "",
  "priority": "MEDIUM",
  "visibleToClient": true,
  "requiresCompetence": false,
  "deadlineBusinessDays": 1,
  "autoCompleteOnAllDelivered": false,
  "usableStandalone": true,
  "usableInProcess": false,
  "isActive": true,
  "documentRequests": [],
  "documentDeliveries": []
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-os-modelsid"></a>

### Detalhe do modelo de OS

- **Method:** `GET`
- **Path:** `/os-models/{id}`
- **Tags:** Modelos de OS

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-os-modelsid"></a>

### Arquivar modelo de OS

- **Method:** `DELETE`
- **Path:** `/os-models/{id}`
- **Tags:** Modelos de OS

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-os-modelsid"></a>

### Alterar modelo de OS

- **Method:** `PATCH`
- **Path:** `/os-models/{id}`
- **Tags:** Modelos de OS

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`autoCompleteOnAllDelivered`**: `boolean`, default: `false`
- **`deadlineBusinessDays`**: `integer | null`, minimum: `1`, maximum: `365`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`description`**: `string | null`, maxLength: `2000`
- **`documentDeliveries`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`
  - **`obligationTypeId`**: `string | null`, pattern: `^[cC][^\s-]{8,}$`
  - **`requiresPayment`**: `boolean`, default: `false`
- **`documentRequests`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`
- **`isActive`**: `boolean`, default: `true`
- **`name`**: `string`, minLength: `1`, maxLength: `120`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`, default: `"MEDIUM"`
- **`requiresCompetence`**: `boolean`, default: `false`
- **`usableInProcess`**: `boolean`, default: `false`
- **`usableStandalone`**: `boolean`, default: `true`
- **`visibleToClient`**: `boolean`, default: `true`

<a id="scalar-example-72"></a>

**Generated example:**

```json
{
  "name": "",
  "description": "",
  "departmentId": "",
  "priority": "MEDIUM",
  "visibleToClient": true,
  "requiresCompetence": false,
  "deadlineBusinessDays": 1,
  "autoCompleteOnAllDelivered": false,
  "usableStandalone": true,
  "usableInProcess": false,
  "isActive": true,
  "documentRequests": [],
  "documentDeliveries": []
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-boardsidstage-times"></a>

### Tempo gasto em cada etapa do processo

- **Method:** `GET`
- **Path:** `/boards/{id}/stage-times`
- **Tags:** Processos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-dashboardos"></a>

### Painel de OS: no prazo, atrasadas, aguardando cliente

- **Method:** `GET`
- **Path:** `/dashboard/os`
- **Tags:** Dashboard

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`from` (required)**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`to` (required)**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-os"></a>

### Lista de OS

- **Method:** `GET`
- **Path:** `/os`
- **Tags:** Ordens de Serviço

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`clientId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`osModelId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`assigneeId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`boardId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`situation`**: `string`, possible values: `"ON_TIME", "DUE_SOON", "LATE", "PAUSED", "WAITING_DEPENDENCY", "DONE", "NONE"`
- **`search`**: `string`, maxLength: `100`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-os"></a>

### Abrir OS avulsa para um cliente

- **Method:** `POST`
- **Path:** `/os`
- **Tags:** Ordens de Serviço

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`osModelId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`assigneeId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`competence`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`dueDate`**: `string`, format: `date-time`

<a id="scalar-example-73"></a>

**Generated example:**

```json
{
  "osModelId": "",
  "clientId": "",
  "competence": "",
  "assigneeId": "",
  "dueDate": "2026-01-15T12:00:00.000Z"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-boardsidos"></a>

### Incluir OS em processo aberto

- **Method:** `POST`
- **Path:** `/boards/{id}/os`
- **Tags:** Processos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`columnId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`osModelId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`assigneeId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`competence`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`dependsOnTaskIds`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`dueDate`**: `string`, format: `date-time`

<a id="scalar-example-74"></a>

**Generated example:**

```json
{
  "osModelId": "",
  "columnId": "",
  "competence": "",
  "assigneeId": "",
  "dueDate": "2026-01-15T12:00:00.000Z",
  "dependsOnTaskIds": []
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidrelease"></a>

### Liberar OS antes da dependência

- **Method:** `POST`
- **Path:** `/tasks/{id}/release`
- **Tags:** Tarefas

Com justificativa.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`reason` (required)**: `string`, minLength: `3`, maxLength: `500`

<a id="scalar-example-75"></a>

**Generated example:**

```json
{
  "reason": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-delay-reasons"></a>

### Listar motivos de atraso

- **Method:** `GET`
- **Path:** `/delay-reasons`
- **Tags:** Motivos de atraso

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-delay-reasons"></a>

### Criar motivo de atraso

- **Method:** `POST`
- **Path:** `/delay-reasons`
- **Tags:** Motivos de atraso

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`name` (required)**: `string`, minLength: `2`, maxLength: `80`
- **`requiresNote`**: `boolean`, default: `false`

<a id="scalar-example-76"></a>

**Generated example:**

```json
{
  "name": "",
  "requiresNote": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-delay-reasonsid"></a>

### Alterar motivo de atraso

- **Method:** `PATCH`
- **Path:** `/delay-reasons/{id}`
- **Tags:** Motivos de atraso

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`isActive`**: `boolean`
- **`name`**: `string`, minLength: `2`, maxLength: `80`
- **`requiresNote`**: `boolean`

<a id="scalar-example-77"></a>

**Generated example:**

```json
{
  "name": "",
  "requiresNote": true,
  "isActive": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-delay-reasonsid"></a>

### Remover motivo de atraso

- **Method:** `DELETE`
- **Path:** `/delay-reasons/{id}`
- **Tags:** Motivos de atraso

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-tasksiddelay-reason"></a>

### Informar motivo de atraso da tarefa

- **Method:** `PATCH`
- **Path:** `/tasks/{id}/delay-reason`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`delayReasonId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`delayNote`**: `string`, maxLength: `500`

<a id="scalar-example-78"></a>

**Generated example:**

```json
{
  "delayReasonId": "",
  "delayNote": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-boardsiddelay-reason"></a>

### Informar motivo de atraso do processo

- **Method:** `PATCH`
- **Path:** `/boards/{id}/delay-reason`
- **Tags:** Processos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`delayReasonId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`delayNote`**: `string`, maxLength: `500`

<a id="scalar-example-79"></a>

**Generated example:**

```json
{
  "delayReasonId": "",
  "delayNote": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templates"></a>

### Listar tarefas recorrentes

- **Method:** `GET`
- **Path:** `/recurring-templates`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templates"></a>

### Criar tarefa recorrente

- **Method:** `POST`
- **Path:** `/recurring-templates`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`dueDayOfPeriod` (required)**: `integer`, minimum: `1`, maximum: `31`
- **`periodicity` (required)**: `string`, possible values: `"WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL"`
- **`title` (required)**: `string`, minLength: `1`, maxLength: `200`
- **`autoCompleteOnAllActivitiesDone`**: `boolean`, default: `false`
- **`competenceMonthOffset`**: `integer`, default: `1`, minimum: `0`
- **`description`**: `string`, maxLength: `10000`
- **`documentDeliveries`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`, maxLength: `200`
  - **`obligationTypeId`**: `string | null`, pattern: `^[cC][^\s-]{8,}$`
  - **`requiresPayment`**: `boolean`, default: `false`
- **`documentRequests`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`, maxLength: `200`
- **`dueBusinessDayRoll`**: `string`, possible values: `"NONE", "FORWARD", "BACKWARD"`, default: `"NONE"`
- **`dueMonthAnchor`**: `integer`, default: `1`, minimum: `1`, maximum: `12`
- **`dueRules`**: `array`, default: `[]`, maxItems: `5600`

  **Items:**

  no additional properties
  - **`dueDayOfPeriod` (required)**: `integer`, minimum: `1`, maximum: `31`
  - **`dueBusinessDayRoll`**: `string`, possible values: `"NONE", "FORWARD", "BACKWARD"`, default: `"NONE"`
  - **`ibgeCityCode`**: `integer`, minimum: `1`, maximum: `9999999`
  - **`uf`**: `string`, possible values: `"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"`
- **`dueScope`**: `string`, possible values: `"FEDERAL", "STATE", "CITY"`, default: `"FEDERAL"`
- **`extraLeadMonths`**: `integer`, default: `0`, minimum: `0`, maximum: `6`
- **`generationDayOfPeriod`**: `integer`, default: `20`, minimum: `1`, maximum: `31`
- **`generationMonthOffset`**: `integer`, default: `1`, minimum: `0`
- **`isActive`**: `boolean`, default: `true`
- **`notifyViaEmail`**: `boolean`, default: `false`
- **`notifyViaWhatsapp`**: `boolean`, default: `true`
- **`onlyListedLocations`**: `boolean`, default: `false`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`, default: `"MEDIUM"`
- **`targetBusinessDayRoll`**: `string`, possible values: `"NONE", "FORWARD", "BACKWARD"`, default: `"NONE"`
- **`targetOffsetDays`**: `integer`, default: `0`
- **`visibleToClient`**: `boolean`, default: `true`

<a id="scalar-example-80"></a>

**Generated example:**

```json
{
  "departmentId": "",
  "title": "",
  "description": "",
  "periodicity": "WEEKLY",
  "priority": "MEDIUM",
  "dueDayOfPeriod": 1,
  "dueBusinessDayRoll": "NONE",
  "dueMonthAnchor": 1,
  "competenceMonthOffset": 1,
  "targetOffsetDays": 0,
  "targetBusinessDayRoll": "NONE",
  "extraLeadMonths": 0,
  "generationMonthOffset": 1,
  "generationDayOfPeriod": 20,
  "autoCompleteOnAllActivitiesDone": false,
  "notifyViaWhatsapp": true,
  "notifyViaEmail": false,
  "visibleToClient": true,
  "isActive": true,
  "documentRequests": [],
  "documentDeliveries": [],
  "dueScope": "FEDERAL",
  "onlyListedLocations": false,
  "dueRules": []
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesfailed-generations"></a>

### Gerações que falharam

- **Method:** `GET`
- **Path:** `/recurring-templates/failed-generations`
- **Tags:** Tarefas recorrentes

O gerente vê só os clientes que ele acompanha.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesmissing"></a>

### Tarefas recorrentes sem gerar

- **Method:** `GET`
- **Path:** `/recurring-templates/missing`
- **Tags:** Tarefas recorrentes

Vencimentos dos meses já abertos que ficaram fora da geração automática (antes do início do vínculo) e não foram gerados nem dispensados. O gerente vê só os clientes que ele acompanha.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesgeneration-rule"></a>

### Dia de geração do escritório

- **Method:** `GET`
- **Path:** `/recurring-templates/generation-rule`
- **Tags:** Tarefas recorrentes

Todo dia `day`, o sistema gera as tarefas que vencem no mês seguinte.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-put-recurring-templatesgeneration-rule"></a>

### Mudar o dia de geração do escritório

- **Method:** `PUT`
- **Path:** `/recurring-templates/generation-rule`
- **Tags:** Tarefas recorrentes

De 1 a 28. Fica na trilha de auditoria. Vale na próxima conferência diária (6h).

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`day` (required)**: `integer`, minimum: `1`, maximum: `28`

<a id="scalar-example-81"></a>

**Generated example:**

```json
{
  "day": 1
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesid"></a>

### Detalhe da tarefa recorrente

- **Method:** `GET`
- **Path:** `/recurring-templates/{id}`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-recurring-templatesid"></a>

### Remover tarefa recorrente

- **Method:** `DELETE`
- **Path:** `/recurring-templates/{id}`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-recurring-templatesid"></a>

### Alterar tarefa recorrente

- **Method:** `PATCH`
- **Path:** `/recurring-templates/{id}`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`autoCompleteOnAllActivitiesDone`**: `boolean`, default: `false`
- **`competenceMonthOffset`**: `integer`, default: `1`, minimum: `0`
- **`departmentId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`description`**: `string`, maxLength: `10000`
- **`documentDeliveries`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`, maxLength: `200`
  - **`obligationTypeId`**: `string | null`, pattern: `^[cC][^\s-]{8,}$`
  - **`requiresPayment`**: `boolean`, default: `false`
- **`documentRequests`**: `array`, default: `[]`, maxItems: `50`

  **Items:**

  no additional properties
  - **`name` (required)**: `string`, minLength: `1`, maxLength: `200`
- **`dueBusinessDayRoll`**: `string`, possible values: `"NONE", "FORWARD", "BACKWARD"`, default: `"NONE"`
- **`dueDayOfPeriod`**: `integer`, minimum: `1`, maximum: `31`
- **`dueMonthAnchor`**: `integer`, default: `1`, minimum: `1`, maximum: `12`
- **`dueRules`**: `array`, default: `[]`, maxItems: `5600`

  **Items:**

  no additional properties
  - **`dueDayOfPeriod` (required)**: `integer`, minimum: `1`, maximum: `31`
  - **`dueBusinessDayRoll`**: `string`, possible values: `"NONE", "FORWARD", "BACKWARD"`, default: `"NONE"`
  - **`ibgeCityCode`**: `integer`, minimum: `1`, maximum: `9999999`
  - **`uf`**: `string`, possible values: `"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"`
- **`dueScope`**: `string`, possible values: `"FEDERAL", "STATE", "CITY"`, default: `"FEDERAL"`
- **`extraLeadMonths`**: `integer`, default: `0`, minimum: `0`, maximum: `6`
- **`generationDayOfPeriod`**: `integer`, default: `20`, minimum: `1`, maximum: `31`
- **`generationMonthOffset`**: `integer`, default: `1`, minimum: `0`
- **`isActive`**: `boolean`, default: `true`
- **`notifyViaEmail`**: `boolean`, default: `false`
- **`notifyViaWhatsapp`**: `boolean`, default: `true`
- **`onlyListedLocations`**: `boolean`, default: `false`
- **`periodicity`**: `string`, possible values: `"WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL"`
- **`priority`**: `string`, possible values: `"LOW", "MEDIUM", "HIGH", "URGENT"`, default: `"MEDIUM"`
- **`targetBusinessDayRoll`**: `string`, possible values: `"NONE", "FORWARD", "BACKWARD"`, default: `"NONE"`
- **`targetOffsetDays`**: `integer`, default: `0`
- **`title`**: `string`, minLength: `1`, maxLength: `200`
- **`visibleToClient`**: `boolean`, default: `true`

<a id="scalar-example-82"></a>

**Generated example:**

```json
{
  "departmentId": "",
  "title": "",
  "description": "",
  "periodicity": "WEEKLY",
  "priority": "MEDIUM",
  "dueDayOfPeriod": 1,
  "dueBusinessDayRoll": "NONE",
  "dueMonthAnchor": 1,
  "competenceMonthOffset": 1,
  "targetOffsetDays": 0,
  "targetBusinessDayRoll": "NONE",
  "extraLeadMonths": 0,
  "generationMonthOffset": 1,
  "generationDayOfPeriod": 20,
  "autoCompleteOnAllActivitiesDone": false,
  "notifyViaWhatsapp": true,
  "notifyViaEmail": false,
  "visibleToClient": true,
  "isActive": true,
  "documentRequests": [],
  "documentDeliveries": [],
  "dueScope": "FEDERAL",
  "onlyListedLocations": false,
  "dueRules": []
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesidassignments"></a>

### Clientes que recebem a recorrência

- **Method:** `GET`
- **Path:** `/recurring-templates/{id}/assignments`
- **Tags:** Tarefas recorrentes

O gerente vê só os clientes que ele acompanha.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Query parameters

- **`q`**: `string`, maxLength: `200`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesidassignments"></a>

### Incluir cliente na recorrência

- **Method:** `POST`
- **Path:** `/recurring-templates/{id}/assignments`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-83"></a>

**Generated example:**

```json
{
  "clientId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesidgeneration-log"></a>

### Registro das gerações

- **Method:** `GET`
- **Path:** `/recurring-templates/{id}/generation-log`
- **Tags:** Tarefas recorrentes

O gerente vê só os clientes que ele acompanha.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesby-clientclientid"></a>

### Recorrências de um cliente

- **Method:** `GET`
- **Path:** `/recurring-templates/by-client/{clientId}`
- **Tags:** Tarefas recorrentes

As ativas do escritório: `linked` e desde qual mês (`startMonth`), se o departamento atende o cliente (`served`) e se o local dele tem vencimento (`inPlace`).

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`clientId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesbatches"></a>

### Lotes de tarefas recorrentes

- **Method:** `GET`
- **Path:** `/recurring-templates/batches`
- **Tags:** Tarefas recorrentes

Os 10 mais recentes, com o andamento.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesbatches"></a>

### Vincular e gerar tarefas recorrentes em lote

- **Method:** `POST`
- **Path:** `/recurring-templates/batches`
- **Tags:** Tarefas recorrentes

Grava os vínculos e o lote e responde 202 com `batchId`; a criação roda em segundo plano, com um aviso por cliente. O controle automático de um vínculo novo começa no primeiro mês escolhido; mês já aberto que ficou de fora é dispensado. Sem `months`, só vincula, e o controle começa no próximo mês a abrir. Um lote por vez em cada escritório; mais de 10 abertos → 409. Fica na trilha de auditoria.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`months` (required)**: `array`, maxItems: `25`

  **Items:**

  `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`clientIds`**: `array`, minItems: `1`, maxItems: `10000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`includeSkipped`**: `boolean`, default: `false`
- **`link`**: `boolean`, default: `false`
- **`templateIds`**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-84"></a>

**Generated example:**

```json
{
  "templateIds": [
    ""
  ],
  "clientIds": [
    ""
  ],
  "months": [
    ""
  ],
  "link": false,
  "includeSkipped": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-recurring-templatesbatchesid"></a>

### Andamento de um lote

- **Method:** `GET`
- **Path:** `/recurring-templates/batches/{id}`
- **Tags:** Tarefas recorrentes

Totais e até 200 falhas com o motivo.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesbatchespreview"></a>

### Prévia de um lote de tarefas recorrentes

- **Method:** `POST`
- **Path:** `/recurring-templates/batches/preview`
- **Tags:** Tarefas recorrentes

Nada é gravado. Conta os vínculos novos, o que será criado, o que já existe, o que foi dispensado ou excluído antes, o que já nasce vencido e, em `problems`, quem não pode receber e por quê (até 200). `link: true` vincula os `clientIds` às `templateIds`; sem listas, vale para o escritório inteiro. `months` são meses de vencimento, de 12 atrás a 12 à frente. Mais de 10.000 vínculos e tarefas → 422.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`months` (required)**: `array`, maxItems: `25`

  **Items:**

  `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`clientIds`**: `array`, minItems: `1`, maxItems: `10000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`includeSkipped`**: `boolean`, default: `false`
- **`link`**: `boolean`, default: `false`
- **`templateIds`**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-85"></a>

**Generated example:**

```json
{
  "templateIds": [
    ""
  ],
  "clientIds": [
    ""
  ],
  "months": [
    ""
  ],
  "link": false,
  "includeSkipped": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesidtask-updatespreview"></a>

### Prévia de atualizar as tarefas já geradas

- **Method:** `POST`
- **Path:** `/recurring-templates/{id}/task-updates/preview`
- **Tags:** Tarefas recorrentes

Nada é gravado. Compara as tarefas dos `months` (de vencimento) com o modelo como está agora e separa em grupos: `CLEAN` (sem movimentação, será gerada de novo), `MOVED` (com movimentação, nunca apagada; `movements` diz o quê), `BLOCKED` (não dá para atualizar; `reason`), `CLOSED` (concluída ou desconsiderada) e `EQUAL` (já igual). `changes` traz antes e depois. `overwriteText` vale só para tarefas de antes do registro do modelo (`withoutRecord`). Lista até 1.000 por grupo de decisão; as contagens são de todas. Mais de 10.000 → 422.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`months` (required)**: `array`, minItems: `1`, maxItems: `25`

  **Items:**

  `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`clientIds`**: `array`, minItems: `1`, maxItems: `10000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`overwriteText`**: `boolean`, default: `false`

<a id="scalar-example-86"></a>

**Generated example:**

```json
{
  "months": [
    ""
  ],
  "clientIds": [
    ""
  ],
  "overwriteText": false
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesidtask-updates"></a>

### Atualizar as tarefas já geradas

- **Method:** `POST`
- **Path:** `/recurring-templates/{id}/task-updates`
- **Tags:** Tarefas recorrentes

Responde 202 com `batchId`; roda em segundo plano, no mesmo andamento dos lotes. `movedAction` vale para as tarefas com movimentação (`ADJUST`, `REPLACE` com `reason`, `KEEP`) e `perTask` muda a escolha de cada uma. `planHash` é o da prévia: se algo mudou → 409. Tarefa que teve movimentação depois disso não é apagada e volta como `moved`. `notifyClients` avisa sobre as ajustadas, um aviso por cliente, pelos canais ligados no escritório e na recorrência, mesmo com o aviso de tarefa criada desligado. Fica na trilha de auditoria.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`months` (required)**: `array`, minItems: `1`, maxItems: `25`

  **Items:**

  `string`, pattern: `^\d{4}-(0[1-9]|1[0-2])$`
- **`movedAction` (required)**: `string`, possible values: `"ADJUST", "REPLACE", "KEEP"`
- **`planHash` (required)**: `string`, minLength: `64`, maxLength: `64`
- **`clientIds`**: `array`, minItems: `1`, maxItems: `10000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`notifyClients`**: `boolean`, default: `false`
- **`overwriteText`**: `boolean`, default: `false`
- **`perTask`**: `array`, default: `[]`, maxItems: `10000`

  **Items:**

  no additional properties
  - **`action` (required)**: `string`, possible values: `"ADJUST", "REPLACE", "KEEP"`
  - **`taskId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`reason`**: `string`, maxLength: `500`

<a id="scalar-example-87"></a>

**Generated example:**

```json
{
  "months": [
    ""
  ],
  "clientIds": [
    ""
  ],
  "overwriteText": false,
  "planHash": "",
  "movedAction": "ADJUST",
  "reason": "",
  "notifyClients": false,
  "perTask": []
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesgeneration-rulepreview"></a>

### Prévia de uma mudança na geração

- **Method:** `POST`
- **Path:** `/recurring-templates/generation-rule/preview`
- **Tags:** Tarefas recorrentes

Nada é gravado. Diz os meses que a mudança abre agora (`months`), quantas tarefas a próxima conferência cria por causa dela (`tasks`) e o primeiro mês ainda não aberto (`firstUnopenedMonth`), a partir do qual vale uma periodicidade nova. Sem `templateId`, só `day`.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`day`**: `integer`, minimum: `1`, maximum: `28`
- **`dueDayOfPeriod`**: `integer`, minimum: `1`, maximum: `31`
- **`dueMonthAnchor`**: `integer`, minimum: `1`, maximum: `12`
- **`extraLeadMonths`**: `integer`, minimum: `0`, maximum: `6`
- **`periodicity`**: `string`, possible values: `"WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL"`
- **`templateId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-88"></a>

**Generated example:**

```json
{
  "day": 1,
  "templateId": "",
  "extraLeadMonths": 0,
  "periodicity": "WEEKLY",
  "dueDayOfPeriod": 1,
  "dueMonthAnchor": 1
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesoccurrencesskip"></a>

### Dispensar gerações

- **Method:** `POST`
- **Path:** `/recurring-templates/occurrences/skip`
- **Tags:** Tarefas recorrentes

A conferência diária não gera mais essas tarefas e a falha sai do alerta; uma pessoa ainda pode gerar depois. O que já tem tarefa não muda. `duePeriod` é o mês (`2027-02`) ou a semana (`2027-W05`) do vencimento. Fica na trilha de auditoria.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`items` (required)**: `array`, minItems: `1`, maxItems: `2000`

  **Items:**

  no additional properties
  - **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`duePeriod` (required)**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2]|W(0[1-9]|[1-4]\d|5[0-3]))$`
- **`templateId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-89"></a>

**Generated example:**

```json
{
  "templateId": "",
  "items": [
    {
      "clientId": "",
      "duePeriod": ""
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-recurring-templatesidassignmentsassignmentid"></a>

### Alterar cliente da recorrência

- **Method:** `PATCH`
- **Path:** `/recurring-templates/{id}/assignments/{assignmentId}`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`assignmentId` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`isActive`**: `boolean`

<a id="scalar-example-90"></a>

**Generated example:**

```json
{
  "isActive": true
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-recurring-templatesidassignmentsassignmentid"></a>

### Tirar cliente da recorrência

- **Method:** `DELETE`
- **Path:** `/recurring-templates/{id}/assignments/{assignmentId}`
- **Tags:** Tarefas recorrentes

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`
- **`assignmentId` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-recurring-templatesidassignmentsbulk-generate"></a>

### Gerar a competência para todos os clientes da recorrência

- **Method:** `POST`
- **Path:** `/recurring-templates/{id}/assignments/bulk-generate`
- **Tags:** Tarefas recorrentes

`duePeriod` limita a um período do mês, por exemplo uma semana que falhou. Período de antes de uma troca de periodicidade gera o mês como a recorrência é hoje.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`assignmentIds` (required)**: `array`, minItems: `1`, maxItems: `5000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`dueMonth` (required)**: `string`, format: `date-time`
- **`duePeriod`**: `string`, pattern: `^\d{4}-(0[1-9]|1[0-2]|W(0[1-9]|[1-4]\d|5[0-3]))$`

<a id="scalar-example-91"></a>

**Generated example:**

```json
{
  "dueMonth": "2026-01-15T12:00:00.000Z",
  "duePeriod": "",
  "assignmentIds": [
    ""
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-client-users"></a>

### Listar usuários do portal

- **Method:** `GET`
- **Path:** `/client-users`
- **Tags:** Usuários do portal

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-users"></a>

### Cadastrar usuário do portal

- **Method:** `POST`
- **Path:** `/client-users`
- **Tags:** Usuários do portal

Pessoa do cliente que acompanha os processos; os acessos são por cliente e departamento. Sem `password`, a pessoa recebe um convite para criar a senha (e-mail, e WhatsApp se o escritório usa e ela tem telefone; vale 48 horas) e a resposta traz `invite` com os canais. Se só acompanha clientes desativados, o convite espera a reativação e a resposta vem sem `invite`.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`accesses` (required)**: `array`, minItems: `1`, maxItems: `5000`

  **Items:**

  no additional properties
  - **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`email` (required)**: `string`, format: `email`
- **`name` (required)**: `string`, minLength: `2`
- **`isActive`**: `boolean`, default: `true`
- **`password`**: `string`
- **`phone`**: `string`

<a id="scalar-example-92"></a>

**Generated example:**

```json
{
  "name": "",
  "email": "hello@example.com",
  "password": "",
  "phone": "",
  "isActive": true,
  "accesses": [
    {
      "clientId": "",
      "departmentId": ""
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-usersinvitesruns"></a>

### Enviar convites em lote

- **Method:** `POST`
- **Path:** `/client-users/invites/runs`
- **Tags:** Usuários do portal

Cria um envio com quem nunca recebeu convite (ativos, sem senha, com algum cliente ativo): todos, os de uma importação (`importId`) ou os dos clientes em `clientIds`. Com um envio já aberto, acrescenta os novos ao fim dele. O envio segue sozinho em dias úteis, das 9h às 18h de Brasília, até o teto diário do escritório (500). Responde `{ created, added, run }`: 201 quando cria, 200 quando acrescenta ou não há ninguém (`added` 0). 404 se a importação ou algum cliente não é do escritório; 503 com o Redis fora do ar.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientIds`**: `array`, minItems: `1`, maxItems: `5000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`importId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-93"></a>

**Generated example:**

```json
{
  "importId": "",
  "clientIds": [
    ""
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-usersinvitesrunspreview"></a>

### Prévia do envio de convites

- **Method:** `POST`
- **Path:** `/client-users/invites/runs/preview`
- **Tags:** Usuários do portal

Com o mesmo corpo do envio, diz quantos contatos entrariam (`people`) e quando começa e termina para eles (`startsAt`, `endsAt`; nulos se não há ninguém ou se o envio aberto está pausado, `paused`). Não envia nem grava nada.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientIds`**: `array`, minItems: `1`, maxItems: `5000`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`
- **`importId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-94"></a>

**Generated example:**

```json
{
  "importId": "",
  "clientIds": [
    ""
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-client-usersinvitesrunscurrent"></a>

### Andamento do envio de convites

- **Method:** `GET`
- **Path:** `/client-users/invites/runs/current`
- **Tags:** Usuários do portal

Responde `{ run }`: o envio aberto ou, por 7 dias, o último que terminou; `null` se não há. Traz totais, `waitingNextWindow` (quando saem os próximos, se nenhum pode sair agora), `heldUntil` (o e-mail e o WhatsApp falharam para vários seguidos: hora da nova tentativa), `estimatedEnd` e `failures` (quem não recebeu após 3 tentativas em dias diferentes).

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-usersinvitesrunsidpause"></a>

### Pausar o envio de convites

- **Method:** `POST`
- **Path:** `/client-users/invites/runs/{id}/pause`
- **Tags:** Usuários do portal

409 se não está em andamento.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-usersinvitesrunsidcancel"></a>

### Cancelar o envio de convites

- **Method:** `POST`
- **Path:** `/client-users/invites/runs/{id}/cancel`
- **Tags:** Usuários do portal

Quem já recebeu continua com o convite. 409 se já terminou.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-usersinvitesrunsidresume"></a>

### Continuar o envio de convites

- **Method:** `POST`
- **Path:** `/client-users/invites/runs/{id}/resume`
- **Tags:** Usuários do portal

409 se não está pausado.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-client-usersid"></a>

### Detalhe do usuário do portal

- **Method:** `GET`
- **Path:** `/client-users/{id}`
- **Tags:** Usuários do portal

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-client-usersid"></a>

### Alterar usuário do portal

- **Method:** `PATCH`
- **Path:** `/client-users/{id}`
- **Tags:** Usuários do portal

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`accesses`**: `array`, minItems: `1`, maxItems: `5000`

  **Items:**

  no additional properties
  - **`clientId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`departmentId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`email`**: `string`, format: `email`
- **`isActive`**: `boolean`
- **`name`**: `string`, minLength: `2`
- **`password`**: `string`
- **`phone`**: `string | null`

<a id="scalar-example-95"></a>

**Generated example:**

```json
{
  "name": "",
  "email": "hello@example.com",
  "password": "",
  "phone": null,
  "isActive": true,
  "accesses": [
    {
      "clientId": "",
      "departmentId": ""
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-client-usersid"></a>

### Remover usuário do portal

- **Method:** `DELETE`
- **Path:** `/client-users/{id}`
- **Tags:** Usuários do portal

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-client-usersidinvite"></a>

### Reenviar convite do portal

- **Method:** `POST`
- **Path:** `/client-users/{id}/invite`
- **Tags:** Usuários do portal

Envia um novo link para criar a senha; o anterior deixa de valer. 404 fora do escritório ou desativado; 409 se a pessoa já criou a senha ou só acompanha clientes desativados; 429 se reenviado há menos de 1 minuto.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-process-templates"></a>

### Listar modelos de processo

- **Method:** `GET`
- **Path:** `/process-templates`
- **Tags:** Modelos de processo

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-process-templates"></a>

### Criar modelo de processo

- **Method:** `POST`
- **Path:** `/process-templates`
- **Tags:** Modelos de processo

Colunas e as OS de cada uma, com dependências.

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`columns` (required)**: `array`, minItems: `1`, maxItems: `50`

  **Items:**

  no additional properties
  - **`title` (required)**: `string`, minLength: `1`
  - **`documents`**: `array`, default: `[]`, maxItems: `50`

    **Items:**

    no additional properties
    - **`name` (required)**: `string`, minLength: `1`
  - **`notifyClient`**: `boolean`, default: `false`
  - **`statusEffect`**: `string`, possible values: `"NONE", "OPEN", "STARTED", "BLOCKED", "DISREGARDED", "DONE"`, default: `"NONE"`
- **`name` (required)**: `string`, minLength: `1`
- **`clientCanRequest`**: `boolean`
- **`deadlineBusinessDays`**: `integer | null`, minimum: `1`, maximum: `365`
- **`departmentId`**: `string | null`, minLength: `1`
- **`description`**: `string`
- **`isActive`**: `boolean`, default: `true`
- **`items`**: `array`, maxItems: `100`

  **Items:**

  no additional properties
  - **`columnIndex` (required)**: `integer`, minimum: `0`
  - **`osModelId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`dependsOn`**: `array`, default: `[]`, maxItems: `100`

    **Items:**

    `integer`, minimum: `0`

<a id="scalar-example-96"></a>

**Generated example:**

```json
{
  "name": "",
  "description": "",
  "isActive": true,
  "departmentId": "",
  "deadlineBusinessDays": 1,
  "clientCanRequest": true,
  "columns": [
    {
      "title": "",
      "statusEffect": "NONE",
      "notifyClient": false,
      "documents": []
    }
  ],
  "items": [
    {
      "osModelId": "",
      "columnIndex": 0,
      "dependsOn": []
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-process-templatesid"></a>

### Detalhe do modelo de processo

- **Method:** `GET`
- **Path:** `/process-templates/{id}`
- **Tags:** Modelos de processo

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-process-templatesid"></a>

### Arquivar modelo de processo

- **Method:** `DELETE`
- **Path:** `/process-templates/{id}`
- **Tags:** Modelos de processo

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-process-templatesid"></a>

### Alterar modelo de processo

- **Method:** `PATCH`
- **Path:** `/process-templates/{id}`
- **Tags:** Modelos de processo

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`clientCanRequest`**: `boolean`
- **`columns`**: `array`, minItems: `1`, maxItems: `50`

  **Items:**

  no additional properties
  - **`title` (required)**: `string`, minLength: `1`
  - **`documents`**: `array`, default: `[]`, maxItems: `50`

    **Items:**

    no additional properties
    - **`name` (required)**: `string`, minLength: `1`
  - **`notifyClient`**: `boolean`, default: `false`
  - **`statusEffect`**: `string`, possible values: `"NONE", "OPEN", "STARTED", "BLOCKED", "DISREGARDED", "DONE"`, default: `"NONE"`
- **`deadlineBusinessDays`**: `integer | null`, minimum: `1`, maximum: `365`
- **`departmentId`**: `string | null`, minLength: `1`
- **`description`**: `string | null`
- **`isActive`**: `boolean`, default: `true`
- **`items`**: `array`, maxItems: `100`

  **Items:**

  no additional properties
  - **`columnIndex` (required)**: `integer`, minimum: `0`
  - **`osModelId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
  - **`dependsOn`**: `array`, default: `[]`, maxItems: `100`

    **Items:**

    `integer`, minimum: `0`
- **`name`**: `string`, minLength: `1`

<a id="scalar-example-97"></a>

**Generated example:**

```json
{
  "name": "",
  "description": null,
  "isActive": true,
  "departmentId": "",
  "deadlineBusinessDays": 1,
  "clientCanRequest": true,
  "columns": [
    {
      "title": "",
      "statusEffect": "NONE",
      "notifyClient": false,
      "documents": []
    }
  ],
  "items": [
    {
      "osModelId": "",
      "columnIndex": 0,
      "dependsOn": []
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-slaconfig"></a>

### Regras de alerta de prazo do escritório

- **Method:** `GET`
- **Path:** `/sla/config`
- **Tags:** SLA

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-slacustom-sound-url"></a>

### Link do som de alerta personalizado

- **Method:** `GET`
- **Path:** `/sla/custom-sound-url`
- **Tags:** SLA

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-slapreferences"></a>

### Minhas preferências de alerta de prazo

- **Method:** `GET`
- **Path:** `/sla/preferences`
- **Tags:** SLA

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-slapreferences"></a>

### Alterar minhas preferências de alerta

- **Method:** `PATCH`
- **Path:** `/sla/preferences`
- **Tags:** SLA

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`dueCriticalSound`**: `string`, possible values: `"CHIME", "BELL", "SOFT_PING", "MUTE", "ORG_CUSTOM"`
- **`dueCriticalVolume`**: `integer`, minimum: `0`, maximum: `100`
- **`targetWarningSound`**: `string`, possible values: `"CHIME", "BELL", "SOFT_PING", "MUTE", "ORG_CUSTOM"`
- **`targetWarningVolume`**: `integer`, minimum: `0`, maximum: `100`

<a id="scalar-example-98"></a>

**Generated example:**

```json
{
  "targetWarningSound": "CHIME",
  "targetWarningVolume": 0,
  "dueCriticalSound": "CHIME",
  "dueCriticalVolume": 0
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readerupload"></a>

### Enviar documentos para o robô ler

- **Method:** `POST`
- **Path:** `/document-reader/upload`
- **Tags:** Robô de documentos

O robô identifica cliente, obrigação e competência e sugere a tarefa.

**Quem pode:** Admin, Gerente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  PDF de até 20 MB.

<a id="scalar-example-99"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-document-readerfila"></a>

### Fila de revisão do robô

- **Method:** `GET`
- **Path:** `/document-reader/fila`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`scope`**: `string`, possible values: `"mine", "department", "all"`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-document-readeridvisualizar"></a>

### Link para ver o documento lido

- **Method:** `GET`
- **Path:** `/document-reader/{id}/visualizar`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-document-readerrejeitados"></a>

### Documentos rejeitados

- **Method:** `GET`
- **Path:** `/document-reader/rejeitados`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-document-readerobrigacoes"></a>

### Tipos de obrigação que o robô reconhece

- **Method:** `GET`
- **Path:** `/document-reader/obrigacoes`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readerobrigacoes"></a>

### Cadastrar tipo de obrigação

- **Method:** `POST`
- **Path:** `/document-reader/obrigacoes`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`code` (required)**: `string`, minLength: `1`
- **`name` (required)**: `string`, minLength: `1`

<a id="scalar-example-100"></a>

**Generated example:**

```json
{
  "code": "",
  "name": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-document-readermetricas"></a>

### Métricas do robô de documentos

- **Method:** `GET`
- **Path:** `/document-reader/metricas`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readerconfirmar-lote"></a>

### Confirmar várias sugestões do robô

- **Method:** `POST`
- **Path:** `/document-reader/confirmar-lote`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`ids` (required)**: `array`, minItems: `1`, maxItems: `50`

  **Items:**

  `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-101"></a>

**Generated example:**

```json
{
  "ids": [
    ""
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readeridconfirmar"></a>

### Confirmar sugestão: anexar o documento à tarefa

- **Method:** `POST`
- **Path:** `/document-reader/{id}/confirmar`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`amount`**: `string`
- **`deliverableId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`paymentDueDate`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`

<a id="scalar-example-102"></a>

**Generated example:**

```json
{
  "deliverableId": "",
  "amount": "",
  "paymentDueDate": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readeridtrocar-tarefa"></a>

### Escolher outra tarefa para o documento

- **Method:** `POST`
- **Path:** `/document-reader/{id}/trocar-tarefa`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`taskId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`amount`**: `string`
- **`deliverableId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`paymentDueDate`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`

<a id="scalar-example-103"></a>

**Generated example:**

```json
{
  "deliverableId": "",
  "amount": "",
  "paymentDueDate": "",
  "taskId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readeridrejeitar"></a>

### Rejeitar documento

- **Method:** `POST`
- **Path:** `/document-reader/{id}/rejeitar`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readeridreabrir"></a>

### Devolver documento rejeitado à fila

- **Method:** `POST`
- **Path:** `/document-reader/{id}/reabrir`
- **Tags:** Robô de documentos

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-notifications"></a>

### Avisos do sino

- **Method:** `GET`
- **Path:** `/notifications`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Query parameters

- **`status`**: `string`, possible values: `"all", "read", "unread"`
- **`type`**: `string`, possible values: `"TASK_COMMENT", "REQUEST_CREATED", "REQUEST_COMMENT", "DOCUMENT_UPLOADED", "DOCUMENT_REMOVED", "APPROVAL_REQUESTED", "APPROVAL_DECIDED", "TASK_ASSUMED", "TASK_ASSIGNED", "BOARD_ASSIGNED", "DOCUMENT_RECEIVED", "DOCUMENT_REJECTED", "REQUEST_STATUS", "TASK_CREATED", "TASK_MOVED", "TASK_COMPLETED", "DOCUMENT_REQUESTED", "DUE_REMINDER"`
- **`clientId`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`from`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`to`**: `string`, pattern: `^\d{4}-\d{2}-\d{2}$`
- **`q`**: `string`, maxLength: `200`
- **`cursor`**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`limit`**: `integer`, minimum: `1`, maximum: `50`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-notificationsunread-count"></a>

### Avisos não lidos

- **Method:** `GET`
- **Path:** `/notifications/unread-count`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsread-all"></a>

### Marcar todos os avisos como lidos

- **Method:** `POST`
- **Path:** `/notifications/read-all`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsread-by-task"></a>

### Marcar como lidos os avisos de uma tarefa

- **Method:** `POST`
- **Path:** `/notifications/read-by-task`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`taskId` (required)**: `string`, minLength: `1`

<a id="scalar-example-104"></a>

**Generated example:**

```json
{
  "taskId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsread-by-request"></a>

### Marcar como lidas as mensagens de uma solicitação

- **Method:** `POST`
- **Path:** `/notifications/read-by-request`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente, Master

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`requestId` (required)**: `string`, minLength: `1`

<a id="scalar-example-105"></a>

**Generated example:**

```json
{
  "requestId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsidread"></a>

### Marcar aviso como lido

- **Method:** `POST`
- **Path:** `/notifications/{id}/read`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-notificationsidunread"></a>

### Marcar aviso como não lido

- **Method:** `POST`
- **Path:** `/notifications/{id}/unread`
- **Tags:** Notificações

**Quem pode:** Admin, Gerente, Membro, Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-tasksidapprovals"></a>

### Aprovações pedidas ao cliente nesta tarefa

- **Method:** `GET`
- **Path:** `/tasks/{id}/approvals`
- **Tags:** Tarefas

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-tasksidapprovals"></a>

### Pedir aprovação ao cliente

- **Method:** `POST`
- **Path:** `/tasks/{id}/approvals`
- **Tags:** Tarefas

O arquivo a aprovar vai depois dos campos.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  Um arquivo de até 20 MB: PDF, imagem (JPG, PNG, GIF, WebP), Word, Excel, TXT, CSV, XML, OFX ou ZIP. O conteúdo precisa bater com a extensão.
- **`message`**: `string`

  Mensagem ao cliente (opcional)
- **`title`**: `string`

  O que o cliente deve aprovar (até 200 caracteres)

<a id="scalar-example-106"></a>

**Generated example:**

```json
{
  "title": "",
  "message": "",
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-approvalsidclose"></a>

### Encerrar aprovação sem resposta do cliente

- **Method:** `POST`
- **Path:** `/approvals/{id}/close`
- **Tags:** Aprovações

JSON `{ reason, note }`, ou multipart com os mesmos campos antes de um print opcional como prova.

**Quem pode:** Admin, Gerente, Membro

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`note` (required)**: `string`, minLength: `1`, maxLength: `2000`
- **`reason` (required)**: `string`, possible values: `"APPROVED_OUTSIDE", "NO_RESPONSE"`

<a id="scalar-example-107"></a>

**Generated example:**

```json
{
  "reason": "APPROVED_OUTSIDE",
  "note": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portalapprovalsidapprove"></a>

### Aprovar o que o escritório enviou

- **Method:** `POST`
- **Path:** `/portal/approvals/{id}/approve`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`note`**: `string`, maxLength: `2000`

<a id="scalar-example-108"></a>

**Generated example:**

```json
{
  "note": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-portalapprovalsidrequest-changes"></a>

### Pedir ajuste no que o escritório enviou

- **Method:** `POST`
- **Path:** `/portal/approvals/{id}/request-changes`
- **Tags:** Portal do cliente

**Quem pode:** Cliente

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`note` (required)**: `string`, minLength: `1`, maxLength: `2000`

<a id="scalar-example-109"></a>

**Generated example:**

```json
{
  "note": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readermodelosanalisar"></a>

### Ler um PDF de exemplo para montar um modelo

- **Method:** `POST`
- **Path:** `/document-reader/modelos/analisar`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `multipart/form-data`

- **`file` (required)**: `string`, format: `binary`

  PDF de até 20 MB.

<a id="scalar-example-110"></a>

**Generated example:**

```json
{
  "file": "@filename"
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-get-document-readermodelos"></a>

### Modelos de leitura

- **Method:** `GET`
- **Path:** `/document-reader/modelos`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readermodelos"></a>

### Criar modelo de leitura

- **Method:** `POST`
- **Path:** `/document-reader/modelos`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`ancoras` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`pagina` (required)**: `integer`, minimum: `1`
  - **`texto` (required)**: `string`, minLength: `1`
  - **`x` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`y` (required)**: `number`, minimum: `0`, maximum: `1`
- **`nome` (required)**: `string`, minLength: `1`
- **`obligationTypeId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`zonas` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`campo` (required)**: `string`, minLength: `1`
  - **`h` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`pagina` (required)**: `integer`, minimum: `1`
  - **`tipo` (required)**: `string`, possible values: `"cnpj", "data", "competencia", "periodo_apuracao", "moeda", "texto"`
  - **`w` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`x` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`y` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`opcional`**: `boolean`

<a id="scalar-example-111"></a>

**Generated example:**

```json
{
  "nome": "",
  "obligationTypeId": "",
  "ancoras": [
    {
      "texto": "",
      "pagina": 1,
      "x": 0,
      "y": 0
    }
  ],
  "zonas": [
    {
      "campo": "",
      "pagina": 1,
      "x": 0,
      "y": 0,
      "w": 0,
      "h": 0,
      "tipo": "cnpj",
      "opcional": true
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-post-document-readermodelosverificar-colisao"></a>

### Verificar se o modelo conflita com outro

- **Method:** `POST`
- **Path:** `/document-reader/modelos/verificar-colisao`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`ancoras` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`pagina` (required)**: `integer`, minimum: `1`
  - **`texto` (required)**: `string`, minLength: `1`
  - **`x` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`y` (required)**: `number`, minimum: `0`, maximum: `1`
- **`paginas` (required)**: `array`, minItems: `1`, maxItems: `500`

  **Items:**

  no additional properties
  - **`itens` (required)**: `array`, maxItems: `50000`

    **Items:**

    no additional properties
    - **`h` (required)**: `number`, minimum: `0`, maximum: `1`
    - **`str` (required)**: `string`
    - **`w` (required)**: `number`, minimum: `0`, maximum: `1`
    - **`x` (required)**: `number`, minimum: `0`, maximum: `1`
    - **`y` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`numero` (required)**: `integer`, minimum: `1`
  - **`altura`**: `number`
  - **`largura`**: `number`
- **`excluirModeloId`**: `string`, pattern: `^[cC][^\s-]{8,}$`

<a id="scalar-example-112"></a>

**Generated example:**

```json
{
  "paginas": [
    {
      "numero": 1,
      "itens": [
        {
          "str": "",
          "x": 0,
          "y": 0,
          "w": 0,
          "h": 0
        }
      ],
      "largura": 1,
      "altura": 1
    }
  ],
  "ancoras": [
    {
      "texto": "",
      "pagina": 1,
      "x": 0,
      "y": 0
    }
  ],
  "excluirModeloId": ""
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-patch-document-readermodelosid"></a>

### Alterar modelo de leitura

- **Method:** `PATCH`
- **Path:** `/document-reader/modelos/{id}`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Request body

**Required:** `true`

**Content type:** `application/json`

no additional properties

- **`ancoras` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`pagina` (required)**: `integer`, minimum: `1`
  - **`texto` (required)**: `string`, minLength: `1`
  - **`x` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`y` (required)**: `number`, minimum: `0`, maximum: `1`
- **`nome` (required)**: `string`, minLength: `1`
- **`obligationTypeId` (required)**: `string`, pattern: `^[cC][^\s-]{8,}$`
- **`zonas` (required)**: `array`, minItems: `1`, maxItems: `200`

  **Items:**

  no additional properties
  - **`campo` (required)**: `string`, minLength: `1`
  - **`h` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`pagina` (required)**: `integer`, minimum: `1`
  - **`tipo` (required)**: `string`, possible values: `"cnpj", "data", "competencia", "periodo_apuracao", "moeda", "texto"`
  - **`w` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`x` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`y` (required)**: `number`, minimum: `0`, maximum: `1`
  - **`opcional`**: `boolean`

<a id="scalar-example-113"></a>

**Generated example:**

```json
{
  "nome": "",
  "obligationTypeId": "",
  "ancoras": [
    {
      "texto": "",
      "pagina": 1,
      "x": 0,
      "y": 0
    }
  ],
  "zonas": [
    {
      "campo": "",
      "pagina": 1,
      "x": 0,
      "y": 0,
      "w": 0,
      "h": 0,
      "tipo": "cnpj",
      "opcional": true
    }
  ]
}
```

#### Responses

##### 200 Default Response

<a id="scalar-operation-delete-document-readermodelosid"></a>

### Arquivar modelo de leitura

- **Method:** `DELETE`
- **Path:** `/document-reader/modelos/{id}`
- **Tags:** Robô de documentos

**Quem pode:** Admin

**Servers:** [Inherited servers](#scalar-context-global-servers)

#### Authentication

- **bearerAuth**: HTTP bearer (`JWT`)

#### Path parameters

- **`id` (required)**: `string`

#### Responses

##### 200 Default Response
