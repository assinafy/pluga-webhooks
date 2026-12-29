# Referência do cliente TypeScript

Importe as funções e tipos de `dist/index.js` após `npm run build`. Os endpoints e campos seguem o [OpenAPI Assinafy](https://api.assinafy.com.br/v1/docs/openapi.json). Os modelos JSON abaixo são exemplos fictícios com todos os campos publicados; campos opcionais, relações e artefatos dependem do estado do recurso. Propriedades dinâmicas são preservadas como retornadas pela API.

## Tipos e configuração

| Tipo | Campos |
|---|---|
| `Environment` | `production` ou `sandbox` |
| `Credentials` | `type: api_key`, `apiKey`, `accountId`, `environment?`; ou `type: oauth2`, `accessToken`, `accountId`, `environment?` |
| `Runtime` | `fetch?`, `now?`, `timeoutMs?`, `maxPages?`, `maxDownloadBytes?`, `trustedDownloadOrigins?` |
| `Account` | `id`, `name?` |
| `WebhookSecret` | `secret`, `previous_secret_expires_at?` e campos adicionais da API |
| `Resource` | `id` e todos os campos adicionais da API |
| `ActionId` | `create_signer`, `get_document`, `create_document_from_template`, `request_signatures` |
| `ListId` | `documents`, `signers`, `templates`, `fields`, `template_roles`, `editor_fields`, `document_pages` |
| `Subscription` | `url`, `email`, `events`, `is_active`, `is_held?`, `held_since?`, `updated_at?` nulo ou ISO 8601. URL/e-mail podem ser nulos na consulta legada |
| `WebhookEndpointInput` | `url`, `email`, `events`; opcionais `name`, `is_active`, `signing_enabled` |
| `WebhookEndpoint` | Configuração, `resource?`, `id`, `name` nulo ou texto, `created_at`, `updated_at`; `is_held?`, `held_since?`; `secret?` na criação ou ao habilitar assinatura |
| `OAuthApplication` | `clientId`, `clientSecret?`, `environment?` |
| `OAuthSession` | Aplicação publicável, `redirectUri`, `state`, `codeVerifier`, `issuer`, `url`; o segredo não é copiado para a sessão criada |
| `OAuthTokens` | `access_token`, `token_type: Bearer`, `expires_in`, `scope`, `refresh_token?`, `id_token?` |

O timeout padrão é 30 segundos; aceita 1–120000 ms. `maxPages` tem padrão 20 e aceita 1–1000. JSON é limitado a 8 MiB; downloads a 50 MiB por padrão. `now` retorna milissegundos Unix. Origem confiável é uma origem HTTPS exata, sem path, credenciais, IP literal ou hostname interno. Runtime e lista de origens são copiados e congelados pelo cliente.

## Métodos de AssinafyClient

| Método | Requisição | Retorno e comportamento |
|---|---|---|
| `new AssinafyClient(credentials, runtime?)` | Nenhuma | Seleciona host e header privado; valida configuração e ID do workspace |
| `workspace()` | `GET /accounts?page=N&per-page=50` | `Account` selecionado; coalesce consultas concorrentes e exige acesso ao ID configurado |
| `accountPath(suffix)` | Consulta workspace quando necessário | `/accounts/ACCOUNT_ID` + suffix; use somente suffix definido pela aplicação |
| `get(path, query?)` | GET autenticado, query codificada | `data` do envelope, com tipo genérico escolhido pelo chamador |
| `envelope(method, path, options?)` | GET/POST/PUT/PATCH/DELETE; opções `query`, `json` ou `form`; `idempotencyKey?` nas [criações idempotentes](#limite-de-créditos-e-criação-idempotente) | `{data, headers}`; exige status do envelope igual ao HTTP |
| `post(path, json, idempotencyKey?)` | POST JSON autenticado, exceto criação de workspace em `/accounts` | Recurso em `data`, com ID válido; use para criações suportadas |
| `upload(path, form, idempotencyKey?)` | POST multipart autenticado | Recurso criado em `data`, com ID válido; boundary gerado pelo transporte |
| `list(path, query?, idKey?)` | GET paginado com 50 registros por página | Lista completa; `idKey` é `id` por padrão ou `document_id` para contratos; falha se páginas forem inconsistentes ou o orçamento acabar |
| `binary(path)` | GET com negociação de JSON/PDF/ZIP/bytes | `Uint8Array`; rejeita páginas JSON/HTML e redirects não autorizados |

`json` e `form` são mutuamente exclusivos; uma chamada com ambos falha antes de acessar a rede.

Os paths de recursos aceitos começam com `/accounts`, `/documents` ou `/webhooks`. Não forneça URL completa nem path codificado. `POST /accounts` é recusado: este cliente seleciona workspaces existentes e não cria contas. Os demais métodos de baixo nível não aplicam as regras de uma ação específica; `runAction` faz os preflights de documento, contatos, papéis e geometria. Não há replay automático.

### Upload e download

```js
const form = new FormData();
form.set('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'example.pdf');
const created = await client.upload(await client.accountPath('/documents'), form);
const bytes = await client.binary(`/documents/${created.id}/download/original`);
```

O multipart aceita PDF, DOC, DOCX ou ODT; use o MIME type e nome reais do arquivo. A resposta é um Document inicialmente em processamento, com pages e sem assignment. A criação por modelo inclui assignment (null inicialmente). has_contract aparece somente na consulta individual autenticada pelo workspace quando disponível; sua ausência significa desconhecido. O download retorna os bytes, sem envelope JSON. Escolha o artefato pela disponibilidade em `document.artifacts`: `original`, `certificated`, `certificate-page`, `pades` ou `bundle` em `/documents/DOCUMENT_ID/download/ARTEFATO`; `thumbnail` em `/documents/DOCUMENT_ID/thumbnail`, como JPEG.

## Envelopes de documentos

O cliente suporta criação idempotente, estimativa, consultas, alterações, adição/remoção de documentos, lembretes, cancelamento e download ZIP pelos métodos existentes. Veja [fluxo e todos os requests/responses](ENVELOPES.md).

## Ações e listas

`runAction(action, client, input?)` retorna o recurso inteiro de `data`. `input` admite `body` e os IDs exigidos pela ação; `get_document` admite `expand`, e as três ações de criação admitem `idempotency_key`. Rejeita campos desconhecidos, enums inválidos, controles e limites fora do contrato.

| Ação | Input | Endpoint e retorno |
|---|---|---|
| `create_signer` | `body: {full_name, email?, whatsapp_phone_number?, government_id?}`, `idempotency_key?` | POST `/accounts/ACCOUNT_ID/signers` → Signer; nome obrigatório; os contatos aceitam null e podem ser adicionados antes do envio |
| `get_document` | `document_id`, `expand?: ["envelope_id", "envelope"]`, body omitido ou `{}` | GET `/documents/DOCUMENT_ID` → Document; assignment incluído, verifica ID e workspace |
| `create_document_from_template` | `template_id`, `body` abaixo, `idempotency_key?` | POST `/accounts/ACCOUNT_ID/templates/TEMPLATE_ID/documents` → Document; modelo `Ready`, papéis completos, editor fields válidos e contatos acessíveis |
| `request_signatures` | `document_id`, `body` descrito abaixo, `idempotency_key?` | POST `/documents/DOCUMENT_ID/assignments` → Assignment; estado válido e nenhum assignment existente, exceto ao repetir a mesma chave |

`loadOptions(list, client, parentId?)` retorna `[{value: "ID", label: "Nome"}]`. Documentos, contatos, modelos e campos consultam a lista do workspace; campos incluem `include_standard=1`. `template_roles` e `editor_fields` exigem template ID e filtram os papéis/placements do modelo; `document_pages` exige document ID e usa o número de página retornado pela API.

`contract` contém os contratos de request/response e schemas usados na validação. `API_URLS` contém os hosts fixos por ambiente. Não altere contratos para adicionar campos; atualize a implementação junto à documentação oficial.

### Verificação e notificação

Os mesmos valores são aceitos em `signers` de `request_signatures` (virtual/collect) e `create_document_from_template`. Configurações de verificação aplicam-se aos papéis Signer; papéis de cópia não assinam.

| verification_method | notification_methods | Contato e requisitos |
|---|---|---|
| `Email` | `["Email"]` | E-mail válido |
| `Whatsapp` | `["Whatsapp"]` | whatsapp_phone_number E.164; plano/créditos |
| `DigitalCertificate` | `["Email"]` ou `["Whatsapp"]` | `method: "virtual"`, canal correspondente e CPF/CNPJ normalizado; recurso ICP-Brasil A1/A3; sozinho em seu passo |
| `IdDocumentFaceMatchBasic` | `["Email"]` ou `["Whatsapp"]` | Canal correspondente e CPF normalizado; recurso ID Document + Face Match |

Exatamente um canal por signatário. Sem os dois campos, usa Email. Só o canal infere a verificação correspondente; só a verificação infere o canal correspondente para Email/Whatsapp e Email para certificado/biometria. O cliente verifica a forma do contato e a API valida CPF/CNPJ, disponibilidade do recurso e créditos. Consulte POST `/documents/DOCUMENT_ID/assignments/estimate-cost` ou POST `/accounts/ACCOUNT_ID/templates/TEMPLATE_ID/documents/estimate-cost` antes de envios cobrados.

Em assignments, modelos e envelopes, `sign_as` é opcional e aceita `Sign`, `Approve`, `Acknowledge`, `Party`, `Witness`, `Intervening`, `Receipt`, `IssuerEndorserGuarantor`, `IssuerEndorserGuarantorSurety`, `Surety`, `PartySurety`, `JointDebtor`, `PartyJointDebtor`, `ContractingParty`, `ContractedParty`, `Landlord`, `Tenant`, `Buyer`, `Seller`, `AttorneyInFact`, `LegalRepresentative`, `Employer` ou `Employee`; `null` e omissão equivalem a `Sign`. A capacidade fica imutável no assignment e é lida por GET `/documents/DOCUMENT_ID/signer-capacities`, na mesma ordem dos signatários. Ela não aparece no retorno do assignment. Entre os webhooks, somente `signer_handoff` e `signer_replaced` a informam.

`DigitalCertificate` exige assignment `virtual`. Em `request_signatures`, use `method: "virtual"`. Em `create_document_from_template`, use um modelo sem campos posicionados para papéis Signer; esses campos fazem o modelo gerar um assignment `collect`. O SDK rejeita as duas combinações incompatíveis antes do envio com `DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL`.

### Limite de créditos e criação idempotente

Em assignments e criação por modelo, `max_total_credits` é opcional, numérico, finito e não negativo. Use o `total_credits` da última estimativa. HTTP 409 com CreditCeilingExceeded recusa o envio sem cobrança; na criação por modelo, uma alta posterior pode terminar em failed/document_processing_failed, sem cobrança. O cliente preserva o HTTP 409 sem expor o corpo privado de erro. Os valores dos exemplos devem ser substituídos pela estimativa atual.

A estimativa usa `client.envelope('POST', path, { json: body })` e não envia convites. Para `/documents/DOCUMENT_ID/assignments/estimate-cost`, envie:

```json
{
  "method": "virtual",
  "signers": [{ "id": "SIGNER_ID", "verification_method": "Whatsapp", "notification_methods": ["Whatsapp"], "sign_as": "Witness", "step": 1, "embedded": false }],
  "approvers": [{ "id": "APPROVER_ID", "verification_method": "Email" }],
  "allow_handoff": false
}
```

`signers` é obrigatório também em collect, com uma entrada por signatário. Inclua entries quando a mesma pessoa assina em duas capacidades. `signer_ids` não é lido na estimativa. Para `/accounts/ACCOUNT_ID/templates/TEMPLATE_ID/documents/estimate-cost`, envie:

```json
{
  "signers": [{ "role_id": "ROLE_ID", "verification_method": "Whatsapp", "notification_methods": ["Whatsapp"], "sign_as": "Party" }]
}
```

Ambos retornam este modelo completo; os números são ilustrativos. Saldos null significam ausência de limite. Verifique has_sufficient_resources e blocking_reason antes de criar:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "documents": 1,
    "credits": 0.45,
    "needs_extra_document": false,
    "extra_document_cost": 1,
    "total_credits": 0.45,
    "breakdown": [{ "code": "NotificationWhatsapp", "name": "Whatsapp Notification", "cost": 0.45, "quantity": 1, "unit_cost": 0.45 }],
    "document_balance": 10,
    "credit_balance": 10,
    "has_sufficient_resources": true,
    "blocking_reason": null,
    "message": null
  }
}
```

Envie `idempotency_key` em `runAction` (`create_signer`, `create_document_from_template` e `request_signatures`), ou `idempotencyKey` em `envelope`; `post` e `upload` aceitam a chave no terceiro argumento. A chave segue no header `Idempotency-Key` somente no POST final, nunca nos preflights. Use um UUID ASCII novo para cada recurso pretendido. Repetir a mesma chave devolve o recurso original e ignora alterações no body.

| Criação | Alcance da chave |
|---|---|
| `/accounts/ACCOUNT_ID/signers`, `/documents`, `/fields`, `/tags` e `/teams` | Usuário, aplicativo OAuth, workspace e rota, enquanto o usuário for membro |
| `/accounts/ACCOUNT_ID/templates/TEMPLATE_ID/documents` | Modelo, sem expiração |
| `/accounts/ACCOUNT_ID/envelopes` | Workspace, sem expiração |
| `/documents/DOCUMENT_ID/assignments` | Documento, sem expiração |

Em OAuth, a chave só vale quando o token também tem o escopo de leitura do recurso. O cliente recusa a chave nas demais operações. Se o documento já tem assignment, `request_signatures` com chave consulta o documento e encaminha a repetição: a mesma chave devolve o assignment original e outra chave recebe HTTP 400. `runAction` valida o body também na repetição: guarde o body original junto da chave. Se ele deixou de ser válido, por exemplo com `expires_at` vencido, repita com `client.post`. Um documento failed conserva a chave; documento excluído resulta em 404; requisição ainda em andamento resulta em 409. O SDK não repete chamadas automaticamente: persista chave e resultado no integrador antes de decidir reconciliar ou repetir.

```js
const sent = await runAction('create_document_from_template', client, {
  template_id: templateId,
  idempotency_key: savedRequestKey,
  body: { signers: [{ id: signerId, role_id: roleId }], max_total_credits: estimate.total_credits },
});
```

### Prazos, contatos e ordem de assinatura

`expires_at` aceita segundos Unix como número ou texto, data ISO, ou data e hora com ou sem fuso. A API usa UTC na ausência do fuso e 23h59 UTC para uma data sem hora. O prazo deve estar entre uma hora no futuro e `2106-02-07T06:28:15Z`. Omissão, `null`, zero ou texto vazio deixam o documento sem prazo. Em assignments, `max_total_credits: null` remove o teto.

`virtual` é o método padrão e exige signatários. Quando todos assinam por e-mail no mesmo passo, envie apenas `{"signer_ids":["SIGNER_ID"]}` no lugar de `signers`. Em `collect` os campos identificam os participantes. Pode-se omitir `signers` ou listar quem precisa de configuração específica. Cada pessoa listada precisa de um campo. Cada passo começa após o anterior. Ao definir `step`, numere todos os participantes a partir de 1, sem lacunas. Uma lista vazia de notificações pede inferência.

Para assinar em duas capacidades, repita o ID exato duas vezes, com `sign_as` explícitos e diferentes. Repita os mesmos canais, verificação, passo e opção `embedded` nas duas entradas. Em `collect` indique a capacidade em cada campo dessa pessoa e posicione pelo menos um por capacidade. A pessoa recebe um convite, assina uma vez e aparece uma vez em `assignment.signers`. A consulta de capacidades devolve as duas linhas.

`copy_receiver_ids` recebe IDs do workspace. Sem e-mail o contato não recebe cópia. A ação também aceita a chave anterior `copy_receivers` e a converte antes do POST. Use uma das duas. A resposta continua trazendo `copy_receivers`.

Em planos pagos, `approvers` lista contatos distintos que aprovam antes do primeiro passo, por Email ou Whatsapp, e exige ao menos uma entrada em `signers`, inclusive em `collect`. Todos devem aprovar e uma recusa interrompe o processo. `allow_handoff` permite que cada participante verificado por Email ou Whatsapp transfira cada documento uma vez; quem recebe não transfere de novo. `reminder` envia até cinco lembretes automáticos por e-mail, `daily` ou `weekly`, em dias úteis das 9h às 18h de São Paulo. Omissão ou `null` desativa os lembretes. A opção `require_scroll_to_end: true` exige que a página de assinatura informe que o participante chegou ao fim do documento.

`require_signature_image: true` só permite assinar depois que o participante criou a imagem da assinatura. Em `collect` ela já é exigida, e `DigitalCertificate` não usa imagem. Em planos pagos, `hide_signers: true` oculta os signatários uns dos outros nas mensagens, na página e na cópia certificada de cada um; `hide_signer_count: true` oculta também a quantidade e exige `hide_signers: true`. Nenhum dos dois aceita `DigitalCertificate`. O assignment retorna `hide_signers` e `hide_signer_count` somente quando ativados. As três opções valem para assignments, modelos, envelopes e agendamentos, e são fixadas na criação.

Em cada campo de `entries`, `field_name` troca o nome mostrado neste documento, com até 255 caracteres e sem HTML, e `field_required` define se o preenchimento é obrigatório. Com `null` ou omissão vale a definição do campo. Campos `signature`, `initial` e `signatureDate` ignoram os dois.

### Substituição de signatário

Em planos pagos, quem enviou o documento pode substituir um signatário que ainda não assinou, verificado por Email ou Whatsapp e sem `embedded`. Aprovadores não podem ser substituídos. As operações exigem API key e não aceitam aplicativos OAuth.

`client.get('/documents/DOCUMENT_ID/signers/SIGNER_ID/replacement')`, sem corpo, mostra os documentos que mudam de mãos, os canais que o novo contato precisa ter e o custo do convite:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "documents": [
      {
        "id": "DOCUMENT_ID",
        "name": "contrato.pdf"
      }
    ],
    "channels": [
      "Email"
    ],
    "credits": 0
  }
}
```

Confirme com `client.envelope('POST', path, { json: body })` no mesmo caminho. Envie todos os IDs de `documents`, na mesma ordem, um contato existente e o motivo, com até 255 caracteres e sem HTML. `max_total_credits` é opcional:

```json
{
  "document_ids": [
    "DOCUMENT_ID"
  ],
  "signer_id": "NEW_SIGNER_ID",
  "reason": "Novo representante da empresa.",
  "max_total_credits": 0
}
```

```json
{
  "status": 200,
  "message": "",
  "data": []
}
```

HTTP 409 indica que a lista de documentos ou o participante mudou, ou que o convite custa mais que o limite. HTTP 403 indica plano, permissão ou prazo encerrado, e 404 indica que não há assinatura pendente. Consulte a prévia de novo antes de repetir. O evento `signer_replaced` confirma a troca, e `signer_handoff` indica a transferência feita pelo próprio signatário.

### Assinatura incorporada

`embedded: true` em um papel Signer ou signer de assignment permite assinatura em iframe com Email ou Whatsapp. A notificação normal continua sendo enviada; `signing_urls` retorna `{ "signer_id": "SIGNER_ID", "url": null, "embedded": true }`. Certificado e biometria não aceitam embedded. O plano precisa de Embed; consulte `client.get(await client.accountPath(''), { expand: 'signing_features' })`. O campo signing_features informa DigitalCertificate, VerificationIdDocumentFaceMatchBasic, WhatsappNotification, Embed e Teams como booleanos; a API ainda verifica plano e saldo no envio.

Registre as origens do seu frontend com API key: POST `/accounts/ACCOUNT_ID/embed-origins` e PUT `.../embed-origins/ORIGIN_ID` usam o mesmo request completo:

```json
{ "origin": "https://app.example.com" }
```

Ambos retornam o modelo abaixo; GET `/accounts/ACCOUNT_ID/embed-origins` retorna uma lista desses objetos em data. DELETE `.../embed-origins/ORIGIN_ID` não envia body e retorna `{ "status": 200, "message": "", "data": [] }`.

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "account_embed_origin",
    "id": "ORIGIN_ID",
    "origin": "https://app.example.com",
    "created_at": "2026-11-11T12:00:00Z"
  }
}
```

A origem é exata, sem path, query, fragmento, credenciais ou wildcard; HTTPS, ou HTTP apenas em localhost/127.0.0.1. Há no máximo dez origens. Use `client.post` para criar, `client.get` para listar e `client.envelope` para PUT/DELETE. Depois do assignment criado e do documento pronto, POST `/documents/DOCUMENT_ID/assignments/ASSIGNMENT_ID/signers/SIGNER_ID/embed-sessions`, sem body, retorna:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "url": "https://app.assinafy.com.br/embed/ONE_TIME_TOKEN",
    "expires_at": "2026-11-11T12:05:00Z"
  }
}
```

Use `client.envelope('POST', path)`: a sessão não tem id. URLs são privadas, de uso único, válidas por cinco minutos. Essas operações de origens e sessões não aceitam tokens de aplicativos OAuth. Mantenha a API key no backend e autorize cada usuário antes de emitir uma sessão. O frontend segue o handshake do [guia oficial de assinatura incorporada](https://api.assinafy.com.br/v1/docs), conferindo `event.origin` e `event.source`; eventos do iframe são apenas sinais para consultar o documento autenticado. O kit não implementa o frontend nem o armazenamento de sessões.

### Biometria e revisão de identidade

Request completo para documento existente, POST `/documents/DOCUMENT_ID/assignments`:

```json
{
  "method": "virtual",
  "signers": [
    {
      "id": "SIGNER_ID",
      "verification_method": "IdDocumentFaceMatchBasic",
      "notification_methods": [
        "Email"
      ],
      "step": 1,
      "embedded": false
    }
  ],
  "max_total_credits": 1.5
}
```

A resposta é o Assignment completo mostrado em `request_signatures`. Seus signatários incluem `identity_verification_status` quando disponível: Pending, InReview, Approved, Declined, Expired ou Abandoned. O cliente preserva o campo em respostas de ações e documentos expandidos. O signatário dá consentimento e faz a captura na interface de assinatura; nenhum dado biométrico é enviado nesta requisição.

InReview permite ao signatário concluir a assinatura. Depois que todos assinam, o documento fica em `pending_identity_review` até a conta decidir todas as revisões. Consulte GET `/documents/DOCUMENT_ID/assignments/ASSIGNMENT_ID/signers/SIGNER_ID/identity-verification`, sem body. A decisão usa POST no mesmo path com `/review`, via `client.envelope('POST', path, { json: body })`, ou a interface da Assinafy. Use IDs obtidos do documento autenticado e preserve o controle de acesso do workspace.

Request completo da decisão:

```json
{
  "decision": "Approved",
  "note": "Conferência concluída pela conta."
}
```

`decision` admite Approved ou Rejected; `note` é opcional, string de até 2000 caracteres ou null. GET e POST retornam o mesmo modelo completo de revisão; exemplo fictício após aprovação:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "id": "REVIEW_ID",
    "status": "Approved",
    "verification_method": "IdDocumentFaceMatchBasic",
    "reason_codes": [
      {
        "code": "NAME_MISMATCH",
        "description": "Nome requer conferência."
      }
    ],
    "evidence_available": true,
    "expected": {
      "name": "Signatário de exemplo",
      "cpf": "39053344705"
    },
    "document": {
      "type": "CNH",
      "name": "Signatário de exemplo",
      "cpf": "39053344705"
    },
    "matches": {
      "cpf": true,
      "name": 0.9,
      "birth_date": null
    },
    "checks": [
      {
        "name": "name",
        "result": "review",
        "score": 0.9,
        "reasons": [
          "NAME_MISMATCH"
        ]
      }
    ],
    "images": [],
    "ruleset_version": "EXAMPLE",
    "evidence_sha256": null,
    "reviewed_by": {
      "id": "USER_ID",
      "name": "Revisor de exemplo"
    },
    "reviewed_at": "2026-10-16T12:00:00Z",
    "review_note": "Conferência concluída pela conta.",
    "completed_at": "2026-10-16T12:00:00Z"
  }
}
```

Aprovar todas as revisões permite a certificação após as assinaturas. Rejected cancela o documento com `rejected_by_user` e notifica os participantes; a nota fica restrita à conta/provedor. Decisões não são repetidas automaticamente. O resumo de evidência não contém imagens ou biometria; imagens de revisão só ficam disponíveis enquanto InReview e devem permanecer na interface autorizada do revisor.

`normalizeEvent` reconhece signer_identity_verified, signer_identity_verification_failed, signer_identity_review_required, signer_identity_review_approved e signer_identity_review_rejected como eventos de documento. O resultado reduzido contém document_id e não expõe evidências. Consulte o catálogo do ambiente antes de inscrever esses eventos.

## Equipes, arquivos e campos

Use GET `/accounts/ACCOUNT_ID/teams` para selecionar a equipe. O upload aceita `team_id` como campo do multipart junto de `file`. O limite do arquivo é 25 MB e 2.000 páginas. Na criação por modelo, envie `team_id` no JSON. A equipe do modelo prevalece e outro ID gera HTTP 400. Sem equipe, o documento fica visível ao workspace. Em `tags`, cada nome aceita até 64 caracteres depois de aparar e reduzir sequências de espaços.

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "id": "TEAM_ID",
      "name": "Vendas",
      "visibility": "team",
      "member_ids": [
        "USER_ID"
      ],
      "created_at": "2026-12-22T12:00:00Z",
      "updated_at": "2026-12-22T12:00:00Z"
    }
  ]
}
```

Para mover um recurso, use PUT em `/documents/DOCUMENT_ID/team`, `/accounts/ACCOUNT_ID/templates/TEMPLATE_ID/team` ou `/accounts/ACCOUNT_ID/envelopes/ENVELOPE_ID/team` com `{"team_id":"TEAM_ID"}`. Somente o proprietário pode retirar a equipe com `null`. O retorno traz, respectivamente, Document, Template ou DocumentEnvelope completos em `data`. Modelos exigem `templates:write` e documentos e envelopes exigem `documents:write`.

GET `/accounts/ACCOUNT_ID/templates` aceita `search`, `tags` com IDs separados por vírgula, `status` como `Ready,Processing` e `sort` por `name` ou `updated_at`, com prefixo `-` para ordem decrescente. Use GET `/accounts/ACCOUNT_ID/signers/SIGNER_ID` para receber o objeto Signer. O signatário escolhe `language` entre `pt-BR` e `en`. Até essa escolha, o campo é nulo.

GET `/accounts/ACCOUNT_ID/documents/search?expand=awaiting_certification` retorna a lista de documentos com o booleano `awaiting_certification`. Quando todos assinaram mas a certificação ainda não começou, ele vale `true` e o status continua `pending_signature`. PUT `/documents/DOCUMENT_ID/cancel` sem corpo retorna o documento cancelado. DELETE `/documents/DOCUMENT_ID?unassigned_only=true` sem corpo retorna `{"status":200,"message":"","data":[]}` ou HTTP 409 se houver assignment. Use o parâmetro para preservar documentos já enviados.

POST `/accounts/ACCOUNT_ID/fields` cria uma definição. Um campo `choice` tem de 2 a 20 opções diferentes de até 100 caracteres Windows-1252, sem espaços nas extremidades, controles, sinais de menor ou maior, nem entidades HTML. `display` aceita `menu` ou `radio`. O assignment conserva as opções disponíveis na criação.

```json
{"name":"Plano","type":"choice","choices":["Mensal","Anual"],"display":"radio","regex":null,"is_required":true,"is_active":true}
```

```json
{"status":200,"message":"","data":{"resource":"field_definition","id":"FIELD_ID","name":"Plano","type":"choice","choices":["Mensal","Anual"],"display":"radio","regex":null,"is_pre_defined":false,"is_active":true,"is_required":true,"is_standard":false,"is_read_only":false,"is_visible":true}}
```

## Agendamento

Agende com `client.post` no documento ou no workspace para envelopes. Acrescente `send_at` ao corpo de criação, de uma hora a 90 dias no futuro, em segundos Unix ou ISO 8601. Defina o vencimento ao menos duas horas depois do envio. Substitua as datas dos exemplos. O agendamento exige plano pago ativo ou contrato. A API valida os dados ao agendar e confere o saldo ao enviar. Uma chamada cria um agendamento e não usa `Idempotency-Key`. Consulte pelo documento antes de repetir uma operação incerta.

Para agendar ou alterar, peça `documents:write`. A lista exige `documents:read` e `documents:write`. GET `/accounts/ACCOUNT_ID/scheduled-sends?document_id=DOCUMENT_ID&page=1&per-page=50` devolve `data` como lista dos objetos abaixo sem `resource`. Acompanhe `pending`, `processing`, `sent`, `cancelled` e `failed`. `next_attempt_at` indica adiamento e `failure_reason` explica a falha.

### schedule_assignment

`POST /documents/{documentId}/scheduled-sends`

Corpo da requisição

```json
{
  "send_at": "2026-12-24T12:00:00Z",
  "method": "virtual",
  "signers": [
    {
      "id": "SIGNER_ID",
      "verification_method": "Email",
      "notification_methods": [
        "Email"
      ]
    }
  ],
  "require_scroll_to_end": true,
  "expires_at": null
}
```

Resposta HTTP 200

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "scheduled_send",
    "id": "SCHEDULED_SEND_ID",
    "type": "assignment",
    "document_ids": [
      "DOCUMENT_ID"
    ],
    "status": "pending",
    "send_at": "2026-12-24T12:00:00Z",
    "next_attempt_at": null,
    "assignment_id": null,
    "envelope_id": null,
    "failure_reason": null,
    "created_at": "2026-12-22T12:00:00Z",
    "processed_at": null
  }
}
```

### schedule_envelope

`POST /accounts/{accountId}/scheduled-sends`

Corpo da requisição

```json
{
  "send_at": "2026-12-24T12:00:00Z",
  "name": "Documentos de exemplo",
  "signers": [
    {
      "id": "SIGNER_ID",
      "sign_as": "Party"
    }
  ],
  "documents": [
    {
      "id": "DOCUMENT_ID",
      "method": "virtual",
      "signer_ids": [
        "SIGNER_ID"
      ]
    }
  ]
}
```

Resposta HTTP 200

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "scheduled_send",
    "id": "SCHEDULED_SEND_ID",
    "type": "envelope",
    "document_ids": [
      "DOCUMENT_ID"
    ],
    "status": "pending",
    "send_at": "2026-12-24T12:00:00Z",
    "next_attempt_at": null,
    "assignment_id": null,
    "envelope_id": null,
    "failure_reason": null,
    "created_at": "2026-12-22T12:00:00Z",
    "processed_at": null
  }
}
```

Para um agendamento pendente, PUT sem corpo em `/accounts/ACCOUNT_ID/scheduled-sends/SCHEDULED_SEND_ID/cancel` cancela e `/accounts/ACCOUNT_ID/scheduled-sends/SCHEDULED_SEND_ID/send` antecipa o envio. Ambos devolvem o mesmo objeto com `processed_at` atualizado. O envio informa `assignment_id` ou `envelope_id`. As [receitas](../recipes/requests.json) trazem os resultados completos de cada transição.

## Notificações e lembretes

Use `client.get` para consultar os históricos com `documents:read`. Os eventos `signature_request_delivered` e `signature_request_opened` indicam entrega e abertura. Um leitor automático de e-mail também pode provocar a abertura. Esses sinais não comprovam assinatura. Os dados de contato e o conteúdo de mensagens são privados.

### notification_history

`GET /documents/{documentId}/notification-history`

Sem corpo de requisição.

Resposta HTTP 200

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "signer_id": "SIGNER_ID",
      "notification_history": [
        {
          "event": "signature_request",
          "status": "delivered",
          "error_code": null,
          "error_message": null,
          "sent_at": "2026-12-22T12:00:00Z",
          "failed_at": null,
          "delivered_at": "2026-12-22T12:00:15Z",
          "opened_at": null
        }
      ]
    }
  ]
}
```

### whatsapp_notifications

`GET /documents/{documentId}/assignments/{assignmentId}/whatsapp-notifications`

Sem corpo de requisição.

Resposta HTTP 200

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "sent_at": "2026-12-22T12:00:00Z",
      "header": "Assinatura",
      "body": "Convite de exemplo",
      "buttons": [
        {
          "text": "Abrir documento"
        }
      ],
      "phone_number": "+12025550123",
      "signer_id": "SIGNER_ID"
    }
  ]
}
```

Para reenvio ou prazo, use `client.envelope` com `documents:write`. Consulte a estimativa antes de reenviar. O valor `total` é o custo do lembrete. O serviço ainda verifica prazo e frequência. HTTP 200 pode trazer `is_sent: false`. PUT `/documents/DOCUMENT_ID/assignments/ASSIGNMENT_ID/reset-expiration` exige `{"expires_at":null}` para retirar o prazo ou um novo vencimento e devolve o Assignment completo de `request_signatures`.

### estimate_reminder

`POST /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/estimate-resend-cost`

Sem corpo de requisição.

Resposta HTTP 200

```json
{
  "status": 200,
  "message": "",
  "data": {
    "total": 0,
    "breakdown": [],
    "credit_balance": 10,
    "has_sufficient_credits": true
  }
}
```

### remind_signer

`PUT /documents/{documentId}/assignments/{assignmentId}/signers/{signerId}/resend`

Sem corpo de requisição.

Resposta HTTP 200

```json
{
  "status": 200,
  "message": "",
  "data": {
    "is_sent": true,
    "document_id": "DOCUMENT_ID",
    "signer_id": "SIGNER_ID"
  }
}
```

A política de alertas do workspace é independente dos convites dos signatários. GET `/accounts/ACCOUNT_ID/notification-policy` sem corpo mostra a configuração. O proprietário usa PUT no mesmo caminho com os campos que deseja alterar. A resposta das duas operações inclui todos os eventos.

```json
{
  "owners_receive_all": false,
  "events": {
    "SignerSigned": true
  }
}
```

```json
{
  "status": 200,
  "message": "",
  "data": {
    "editable": true,
    "owners_receive_all": false,
    "events": {
      "DocumentCompleted": true,
      "SignerDeclined": true,
      "DocumentCancelled": true,
      "DocumentAboutToExpire": true,
      "DocumentExpired": true,
      "DocumentExpirationReset": true,
      "DocumentProcessingFailed": true,
      "TemplateProcessingFailed": true,
      "SignerWhatsappFailed": true,
      "SignerEmailFailed": true,
      "ContractRenewalNotice": true,
      "ContractExpiring": true,
      "ContractExpired": true,
      "ContractRenewed": true,
      "SignerViewed": true,
      "SignerSigned": true,
      "SignerIdentityReviewRequired": true
    }
  }
}
```

## Gestão de contratos

`listContracts`, `getContract`, `getContractFamily`, `updateContract`, `renewContract` e `terminateContract`, com todos os tipos, filtros e payloads completos, estão em [CONTRACTS.md](CONTRACTS.md). As quatro ações de documentos continuam disponíveis em `runAction`.

Templates aceitam `id` ou `email` por papel. Vários contatos podem assinar no mesmo papel Signer, com uma entrada para cada um. Sem id, o e-mail pode reutilizar um contato do workspace, exceto quando o próprio signatário informou esse endereço na confirmação de dados. Use o ID para escolher o contato exato. Sem id, envie sempre name e, no canal Whatsapp, whatsapp_phone_number; um contato reutilizado mantém os próprios dados. Em editor_fields, value aceita texto não vazio, número ou true. Id prevalece se ambos forem enviados. Todos os papéis Signer e campos Editor são obrigatórios, CopyReceiver é opcional. Cada signer precisa de um campo em collect. A criação por modelo responde uploaded/assignment null e conclui o envio em segundo plano; acompanhe pending_signature ou failed.

## Webhooks

| Função | Request | Response |
|---|---|---|
| `getSubscription(client)` | GET `/accounts/ACCOUNT_ID/webhooks/subscriptions` | Subscription ou null; consulta o endpoint mais antigo |
| `registerSubscription(client, input)` | Consulta configuração/catalogo, depois PUT no path legado | Subscription; reutiliza configuração idêntica e recusa substituir outra |
| `listWebhookEndpoints(client)` | GET `/accounts/ACCOUNT_ID/webhooks/endpoints` | WebhookEndpoint[] |
| `registerWebhookEndpoint(client, input)` | Consulta catálogo/lista, depois POST `/accounts/ACCOUNT_ID/webhooks/endpoints` | WebhookEndpoint; reutiliza URL idêntica ou preserva endpoints de outras integrações |
| `updateWebhookEndpoint(client, endpointId, input)` | PUT `/accounts/ACCOUNT_ID/webhooks/endpoints/ENDPOINT_ID`; somente campos enviados | WebhookEndpoint atualizado |
| `deleteWebhookEndpoint(client, endpointId)` | DELETE no endpoint selecionado | `void`; envelope HTTP contém `data: []` |
| `getWebhookSecret(client, endpointId, rotate?)` | GET `.../secret`; com `rotate: true`, POST `.../secret/rotate` | String `whsec_...`; GET exige API key, rotação também aceita OAuth `webhooks:write`; HTTP 400 quando a assinatura está desativada |
| `rotateWebhookSecret(client, endpointId, input?)` | POST `.../secret/rotate`; `{ keep_previous?: boolean }` | `WebhookSecret` completo; API key ou OAuth `webhooks:write` |
| `verifyWebhookSignature(rawBody, headers, secret, now?)` | Nenhuma; corpo UTF-8 original e objeto Headers | Promise void se válida; HMAC-SHA256 e janela de ±300 s |
| `normalizeEvent(input, accountId, webhookId?)` | Nenhuma; objeto já autenticado, ID do workspace e header opcional | Evento reduzido descrito abaixo |

Cadastro/atualização de endpoints exigem URL pública HTTPS neste cliente, e-mail e códigos de evento do catálogo. O serviço permite um endpoint gratuito ou até três em planos pagos; a API aplica o limite. `is_active` tem padrão true e `signing_enabled` false. A rotação padrão invalida imediatamente o segredo anterior; `keep_previous: true` conserva a assinatura antiga junto à nova por 24 horas. Não grave o segredo no payload de evento nem o encaminhe à Pluga.

Criar com `signing_enabled: true` retorna `secret` uma vez, inclusive por OAuth. Guarde-o antes de concluir a instalação. Reutilizar um endpoint já existente retorna os dados de listagem, sem secret. Consultar o segredo depois exige API key. A rotação aceita OAuth com `webhooks:write` e retorna o novo segredo; atualize o receptor imediatamente. PUT que habilita assinatura retorna o novo `secret` uma vez, inclusive por OAuth.

As entregas têm até seis tentativas, cerca de dez minutos entre elas; conexão/timeout, 408, 429 e 5xx permitem retry. Dez falhas consecutivas pausam o endpoint (`is_held`, `held_since` em segundos Unix). Sondagens após 3, 15 e 60 minutos, depois a cada seis horas, recuperam a entrega. Alterar URL ou enviar is_active true também libera a pausa. O histórico é mantido por sete dias e inclui `webhook_id`, `attempt`, `kind` (scheduled/probe/manual) e `will_retry`.

O helper legado exige `is_active: true` e configuração completa; alteração de configuração existente exige operação explícita no endpoint. Mutações devem ser feitas uma vez no setup, sem repetição em cada documento.

```json
{
  "deduplication_key": "WORKSPACE_ID:MESSAGE_ID",
  "activity_id": 10001,
  "account_id": "WORKSPACE_ID",
  "event": "document_ready",
  "created_at": 1791028800,
  "document_id": "DOCUMENT_ID",
  "status": "certificated"
}
```

Sem `webhookId`, a chave termina no ID da atividade. `document_id` aparece somente para eventos conhecidos de documento, com `object.type: Document`; `status` aparece quando fornecido. Eventos novos são tolerados sem inventar document ID. O helper não autentica mensagens nem implementa deduplicação persistente.

Um endpoint desativado que nunca foi configurado pode ter `url` e `email` nulos.

`document_approved` e `approval_rejected` informam a decisão de um aprovador. `signer_handoff` e `signer_replaced` informam a troca de um signatário. O payload original traz nomes e motivo, que o normalizador omite.

Também são eventos de documento `document_expiring` (prazo menor que 24 horas), `document_expired`, `signature_reminder_sent` e `signature_request_delivery_failed`. Os dois últimos podem trazer contato no payload original; `normalizeEvent` omite esse payload e conserva apenas o ID e estado do documento.

### Rotação com período de transição

```js
const rotated = await rotateWebhookSecret(client, endpointId, { keep_previous: true });
```

Request completo do POST `/accounts/ACCOUNT_ID/webhooks/endpoints/ENDPOINT_ID/secret/rotate`:

```json
{ "keep_previous": true }
```

```json
{
  "status": 200,
  "message": "",
  "data": {
    "secret": "whsec_ZXhhbXBsZS1vbmx5",
    "previous_secret_expires_at": "2026-11-12T12:00:00Z"
  }
}
```

Sem keep_previous, ou com false, a resposta não contém previous_secret_expires_at. `getWebhookSecret(..., true)` mantém o retorno string e a rotação imediata. Com true, webhook-signature carrega as duas assinaturas até o prazo; verifyWebhookSignature aceita a assinatura correspondente à chave configurada. Guarde o novo segredo e troque o receptor antes do prazo. Uma segunda rotação remove o segredo mais antigo, mesmo antes das 24 horas. Resposta incompleta mantém outcomeUnknown; não repita a rotação para tentar recuperar a primeira resposta.

### Histórico e reenvio

Use `client.list(await client.accountPath('/webhooks'), query)` para GET de todas as entregas. Filtros: endpoint_id, event, delivered (texto true/false), from/to (segundos Unix). A API mantém sete dias. Request sem body; resposta HTTP de uma página:

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "resource": "activity_dispatching_history",
      "id": "10001",
      "event": "document_ready",
      "activity_id": 10001,
      "endpoint_id": "ENDPOINT_ID",
      "endpoint": "https://receiver.example.com/hook",
      "payload": null,
      "delivered": false,
      "webhook_id": "MESSAGE_ID",
      "attempt": 1,
      "kind": "scheduled",
      "will_retry": true,
      "http_status": 503,
      "response_body": null,
      "error": null,
      "created_at": "2026-10-28T12:00:00Z",
      "updated_at": "2026-10-28T12:00:00Z",
      "duration_ms": 184
    }
  ]
}
```

Para reenviar uma entrega específica, use `client.envelope('POST', await client.accountPath('/webhooks/HISTORY_ID/retry'))`, sem body. Exige `webhooks:write` com OAuth. Retorna o mesmo modelo de item em data, com kind manual, inclusive se o endpoint estiver pausado. Sucesso libera a pausa. Essa chamada envia uma mensagem e pode disparar efeitos no destino; execute apenas de forma explícita. Nunca use `post` aqui, pois deployments legados podem retornar ID numérico.

Use POST `/accounts/ACCOUNT_ID/webhooks/endpoints/ENDPOINT_ID/test` sem corpo para solicitar uma entrega `webhook_test` ao endpoint selecionado, mesmo pausado. A resposta usa o modelo de histórico com `kind: "manual"`. Esse evento não entra na inscrição. DELETE `/accounts/ACCOUNT_ID/webhooks/endpoints` aceita `url` exata na query, sem corpo, e retorna `{"status":200,"message":"","data":[]}`. Prefira o ID quando disponível para evitar registrar a URL privada.

## OAuth2

Os escopos abaixo incluem as leituras que as ações fazem antes de gravar. A descoberta informa quais estão disponíveis.

| Operação | Escopos do aplicativo |
|---|---|
| Criar contato | `documents:write` |
| Consultar documentos, contatos, campos, histórico e catálogo | `documents:read` |
| Upload, estimativas e envio de assignments ou envelopes | `documents:write` e `documents:read` para as consultas |
| Criar por modelo | `templates:read`, `templates:write` e `documents:read` |
| Ver workspace, inscrições e endpoints | `account:read` |
| Configurar webhook com validação de catálogo | `webhooks:write`, `account:read` e `documents:read` |
| Listar equipes e administrar equipes | `teams:read` para listar e `teams:write` para administrar |
| Renovar a conexão | `offline_access` no consentimento inicial |

GET `/accounts` aceita OAuth sem escopo adicional. A emissão de sessões Embed, a administração de origens, a política de notificações, a decisão de revisão de identidade, a substituição de signatário e a leitura de segredo exigem API key neste cliente.

| Função | Input | Request/response |
|---|---|---|
| `createOAuthAuthorization(application, runtime?)` | OAuthApplication + `redirectUri`, `scopes` | GET discovery do issuer; retorna OAuthSession com URL, state aleatório e PKCE S256 |
| `exchangeOAuthCode(session, callbackUrl, clientSecret?, runtime?)` | Sessão guardada no servidor e URL completa do callback | POST form `/oauth/token` com grant authorization_code; retorna OAuthTokens |
| `refreshOAuthToken(application, refreshToken, runtime?)` | Client emissor e token atual | Discovery + POST form `/oauth/token` com grant refresh_token; retorna novos tokens |
| `revokeOAuthToken(application, token, runtime?)` | Client emissor e access/refresh token | Discovery + POST form `/oauth/revoke`; retorna void com HTTP 200 |

Discovery: produção `https://auth.assinafy.com.br/.well-known/oauth-authorization-server`; sandbox `https://auth-sandbox.assinafy.com.br/.well-known/oauth-authorization-server`. Os helpers verificam issuer e endpoints do ambiente antes de enviar tokens. Callback exige HTTPS, URI cadastrada, state e issuer corretos; query de aplicação é preservada. Não use parâmetros reservados de resposta OAuth na URI cadastrada.

Form de troca de código:

```text
grant_type=authorization_code
client_id=CLIENT_ID
client_secret=CLIENT_SECRET
code=ONE_TIME_CODE
redirect_uri=https://app.example.com/oauth/callback
code_verifier=PKCE_VERIFIER
resource=https://api.assinafy.com.br
```

Omita client_secret em clientes public. A troca usa `application/x-www-form-urlencoded` e valores codificados por URLSearchParams. O código vale 60 segundos e só pode ser usado uma vez. Token response não usa envelope:

```json
{
  "access_token": "ACCESS_TOKEN",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "account:read documents:read",
  "refresh_token": "REFRESH_TOKEN",
  "id_token": null
}
```

`refresh_token` existe quando `offline_access` foi consentido. Esse sinal não aparece no `scope` do access token. O `id_token` depende de openid. O cliente não valida ID tokens OIDC. No refresh, envie grant_type=refresh_token, client_id, refresh_token e client_secret apenas para confidential. Na revogação, envie client_id, token e o segredo se aplicável. O helper recusa refresh sem um token novo e utilizável. Tokens rotacionam; serialize refresh por conexão, persista o novo token antes de uso e reconcilie timeouts. Não tente novamente com o token antigo.

Requests completos de refresh e revogação, com o mesmo Content-Type da troca de código:

```text
grant_type=refresh_token
client_id=CLIENT_ID
client_secret=CLIENT_SECRET
refresh_token=REFRESH_TOKEN
```

```text
client_id=CLIENT_ID
client_secret=CLIENT_SECRET
token=ACCESS_OR_REFRESH_TOKEN
```

Refresh retorna o modelo OAuthTokens acima com os tokens atuais; revogação retorna HTTP 200 com `{"status":200,"message":"","data":[]}`. O helper retorna void e também aceita corpo vazio. Em clientes public, omita client_secret em ambos. Nunca registre esses bodies.

`createOAuthAuthorization` recebe `{ clientId, clientSecret?, environment?, redirectUri, scopes }`, consulta discovery e retorna uma sessão com estes campos (valores fictícios):

```json
{
  "clientId": "CLIENT_ID",
  "environment": "production",
  "redirectUri": "https://app.example.com/oauth/callback",
  "state": "STATE_GENERATED_FOR_THIS_ATTEMPT",
  "codeVerifier": "PKCE_VERIFIER_GENERATED_FOR_THIS_ATTEMPT_43_CHARS",
  "issuer": "https://auth.assinafy.com.br",
  "url": "https://auth.assinafy.com.br/oauth/authorize?response_type=code&client_id=CLIENT_ID&redirect_uri=https%3A%2F%2Fapp.example.com%2Foauth%2Fcallback&scope=account%3Aread&state=STATE_GENERATED_FOR_THIS_ATTEMPT&code_challenge=S256_CHALLENGE&code_challenge_method=S256&resource=https%3A%2F%2Fapi.assinafy.com.br"
}
```

Guarde a sessão completa no servidor por tentativa, vinculada ao usuário; redirecione somente para url. Consuma a sessão atomicamente antes da troca e não exponha codeVerifier ao browser. O segredo do cliente não é copiado para a sessão criada; passe-o separadamente a exchangeOAuthCode quando confidential. Os helpers recebem armazenamento/serialização de refresh do integrador, sem estado global de conexões.

## Erros

HTTP 429 também pode indicar o limite diário de convites por e-mail. Respeite `retryAfterSeconds` quando disponível. A estimativa de créditos não garante que o envio esteja dentro da cota. Após HTTP 408 ou falha de transporte em uma escrita, consulte o recurso antes de decidir como prosseguir. Para um grant OAuth incerto, reconecte sem reapresentar o código ou o refresh token.

`IntegrationError` estende Error. Campos: `code: string`, `httpStatus?: number`, `outcomeUnknown: boolean`, `safeToRetry: boolean`, `retryAfterSeconds?: number`. A mensagem é segura para logs resumidos; não inclui upstream bodies.

Respostas de gravação incompatíveis com a configuração solicitada também têm `outcomeUnknown: true`, inclusive endpoints, inscrição legada, exclusão e rotação de segredo. Inspecione o resultado remoto antes de repetir, mesmo quando code é INVALID_RESPONSE.

- `API_ERROR`: status HTTP, sem replay; leituras 408/429/5xx podem ser repetidas depois do intervalo.
- `MUTATION_OUTCOME_UNKNOWN`: escrita com resposta incerta; confira o workspace antes de replay.
- `OAUTH_OUTCOME_UNKNOWN`: troca possivelmente concluída; não reutilize code/refresh token automaticamente.
- `INVALID_INPUT`, `INVALID_STEPS`, `INVALID_SIGNERS`, `INVALID_NOTIFICATION`, `INVALID_PHONE`, `INVALID_EXPIRATION`, `UNKNOWN_ACTION`, `UNKNOWN_LIST`, `INVALID_ID`, `INVALID_CREDENTIALS`, `INVALID_RUNTIME`, `UNSUPPORTED_OPERATION`: corrigir configuração/input; criação de workspace não faz parte deste cliente.
- `WORKSPACE_ACCESS_DENIED`, `SIGNER_NOT_FOUND`, `INVALID_CONTACT`, `INVALID_GOVERNMENT_ID`: corrigir conexão ou contato.
- `TEMPLATE_NOT_FOUND`, `TEMPLATE_NOT_READY`, `INVALID_ROLE_MAPPING`, `INVALID_EDITOR_FIELDS`, `DOCUMENT_NOT_READY`, `ALREADY_SENT`, `INVALID_ENTRIES`, `INVALID_VERIFICATION`, `DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL`: corrigir estado, método ou mapeamento.
- `INVALID_RESPONSE`, `INVALID_CONTRACT`, `MISSING_CAPABILITY`, `PAGINATION_LIMIT`, `PAGINATION_INCONSISTENT`, `RESPONSE_TOO_LARGE`, `REDIRECT_BLOCKED`, `INVALID_FILE_RESPONSE`, `TRANSPORT_ERROR`: revisar resposta/limites/transporte.
- `INVALID_WEBHOOK_SIGNATURE`, `INVALID_EVENT`, `UNKNOWN_EVENT`, `EXISTING_SUBSCRIPTION`: corrigir receptor/configuração.
- `INVALID_OAUTH_CALLBACK`, `OAUTH_DENIED`, `OAUTH_ERROR`: interromper fluxo e reconectar/corrigir aplicação.

## Payloads completos das ações

O campo `data` é desembrulhado pelo cliente. Exemplos de resposta abaixo incluem o envelope HTTP para configurar modelos da Pluga. IDs, contatos e URLs são fictícios; arrays e objetos livres podem incluir campos adicionais em execução.

### create_signer

`POST /accounts/{accountId}/signers`

Request JSON:

```json
{
  "full_name": "John Dove",
  "email": "signer@example.com",
  "whatsapp_phone_number": "+5548999990000",
  "government_id": "390.533.447-05"
}
```

Response HTTP:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "signer",
    "id": "62d6ee35c7741ca4006b9e11",
    "full_name": "John Signer",
    "email": "signer@example.com",
    "whatsapp_phone_number": "+5548999990000",
    "government_id": "39053344705",
    "has_accepted_terms": false,
    "language": null
  }
}
```

### get_document

`GET /documents/{documentId}` não envia body e já inclui assignment. Para os campos envelope_id/envelope do exemplo, envie `expand: ["envelope_id", "envelope"]` em runAction; a query HTTP é `expand=envelope_id,envelope`. Ambos são null para documento avulso e ausentes sem expansão.

Response HTTP:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "document",
    "id": "DOCUMENT_ID",
    "account_id": "ACCOUNT_ID",
    "template_id": null,
    "team_id": null,
    "name": "document.pdf",
    "status": "pending_signature",
    "artifacts": {
      "original": "https://api.assinafy.com.br/v1/documents/DOCUMENT_ID/download/original"
    },
    "is_closed": false,
    "signing_url": "https://app.assinafy.com.br/sign/DOCUMENT_ID",
    "decline_reason": null,
    "declined_by": null,
    "tags": [
      {
        "id": "RESOURCE_ID",
        "name": "EXAMPLE",
        "color": null
      }
    ],
    "assignment": {
      "resource": "assignment",
      "id": "ASSIGNMENT_ID",
      "sender_email": "sender@example.com",
      "method": "collect",
      "expires_at": null,
      "message": "EXAMPLE",
      "signers": [
        {
          "resource": "signer",
          "id": "SIGNER_ID",
          "full_name": "Signatário de exemplo",
          "email": "signer@example.com",
          "whatsapp_phone_number": "+5548999990000",
          "government_id": "39053344705",
          "has_accepted_terms": true,
          "language": null,
          "verification_method": "Email",
          "notification_methods": [
            "Email"
          ],
          "step": 1,
          "notified": true,
          "identity_verification_status": null,
          "completed": false,
          "notification_history": [
            {
              "event": "signature_request",
              "status": "sent",
              "error_code": null,
              "error_message": null,
              "sent_at": "2026-10-28T12:00:00Z",
              "failed_at": null
            }
          ]
        }
      ],
      "copy_receivers": [
        {
          "resource": "signer",
          "id": "COPY_RECEIVER_ID",
          "full_name": "Signatário de exemplo",
          "email": "copy@example.com",
          "whatsapp_phone_number": "+5548999990000",
          "government_id": "39053344705",
          "has_accepted_terms": true,
          "language": null
        }
      ],
      "items": [
        {
          "id": "ITEM_ID",
          "page": {
            "id": "PAGE_ID",
            "number": 1,
            "height": 2100,
            "width": 1275,
            "download_url": "https://api.assinafy.com.br/v1/documents/DOCUMENT_ID/pages/PAGE_ID/download"
          },
          "signer": {
            "resource": "signer",
            "id": "SIGNER_ID",
            "full_name": "Signatário de exemplo",
            "email": "signer@example.com",
            "whatsapp_phone_number": "+5548999990000",
            "government_id": "39053344705",
            "has_accepted_terms": true,
            "language": null
          },
          "field": {
            "resource": "field_definition",
            "id": "FIELD_ID",
            "name": "Assinatura",
            "type": "signature",
            "regex": null,
            "is_pre_defined": true,
            "is_active": true,
            "is_required": true,
            "is_standard": true,
            "is_read_only": false,
            "is_visible": true
          },
          "field_name": null,
          "display_settings": {
            "left": 20,
            "top": 30,
            "width": 100,
            "height": 50,
            "fontSize": 20
          },
          "value": null,
          "completed": false
        }
      ],
      "summary": {
        "signer_count": 1,
        "completed_count": 0,
        "signers": [
          {
            "resource": "signer",
            "id": "SIGNER_ID",
            "full_name": "Signatário de exemplo",
            "email": "signer@example.com",
            "whatsapp_phone_number": "+5548999990000",
            "government_id": "39053344705",
            "has_accepted_terms": true,
            "language": null,
            "completed": false
          }
        ]
      },
      "signing_urls": [
        {
          "signer_id": "SIGNER_ID",
          "url": "https://app.assinafy.com.br/sign/DOCUMENT_ID?email=signer%40example.com",
          "embedded": false
        }
      ],
      "document_id": "DOCUMENT_ID",
      "created_at": "2026-10-28T12:00:00Z"
    },
    "pages": [
      {
        "id": "PAGE_ID",
        "number": 1,
        "height": 2100,
        "width": 1275,
        "download_url": "https://api.assinafy.com.br/v1/documents/DOCUMENT_ID/pages/PAGE_ID/download"
      }
    ],
    "created_at": "2026-06-03T03:54:16Z",
    "updated_at": "2026-06-03T03:54:16Z",
    "has_contract": false,
    "verification_code": null,
    "verification_url": null,
    "envelope_id": null,
    "envelope": null
  }
}
```

### create_document_from_template

`POST /accounts/{accountId}/templates/{templateId}/documents`

Request JSON:

```json
{
  "signers": [
    {
      "role_id": "ROLE_ID",
      "id": "SIGNER_ID",
      "verification_method": "Email",
      "notification_methods": [
        "Email"
      ],
      "step": 1,
      "email": "signer@example.com",
      "name": "Signatário de exemplo",
      "whatsapp_phone_number": "+5548999990000",
      "embedded": false,
      "sign_as": "Party"
    }
  ],
  "editor_fields": [
    {
      "field_id": "EDITOR_FIELD_ID",
      "value": "Field value"
    }
  ],
  "name": "sample-contract-one-page.pdf",
  "message": "Message to the signers",
  "expires_at": "2099-01-01T12:00:00Z",
  "tags": [
    "EXAMPLE"
  ],
  "team_id": null,
  "max_total_credits": 1.5,
  "require_signature_image": true,
  "hide_signers": true,
  "hide_signer_count": true
}
```

Response HTTP:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "document",
    "id": "DOCUMENT_ID",
    "account_id": "ACCOUNT_ID",
    "template_id": "TEMPLATE_ID",
    "team_id": null,
    "name": "document.pdf",
    "status": "uploaded",
    "artifacts": {
      "original": "https://api.assinafy.com.br/v1/documents/DOCUMENT_ID/download/original"
    },
    "is_closed": false,
    "signing_url": "https://app.assinafy.com.br/sign/DOCUMENT_ID",
    "decline_reason": null,
    "declined_by": null,
    "tags": [
      {
        "id": "RESOURCE_ID",
        "name": "EXAMPLE",
        "color": null
      }
    ],
    "assignment": null,
    "pages": [],
    "created_at": "2026-06-03T03:54:16Z",
    "updated_at": "2026-06-03T03:54:16Z",
    "verification_code": null,
    "verification_url": null
  }
}
```

### request_signatures

`POST /documents/{documentId}/assignments`

Request JSON:

```json
{
  "method": "collect",
  "signers": [
    {
      "id": "SIGNER_ID",
      "verification_method": "Email",
      "notification_methods": [
        "Email"
      ],
      "step": 1,
      "embedded": false,
      "sign_as": "Witness"
    }
  ],
  "entries": [
    {
      "page_id": "PAGE_ID",
      "fields": [
        {
          "signer_id": "SIGNER_ID",
          "field_id": "FIELD_ID",
          "display_settings": {
            "left": 69,
            "top": 282,
            "width": 421,
            "height": 45.86,
            "fontFamily": "Arial",
            "fontSize": 22,
            "backgroundColor": "#D5EBFF"
          },
          "sign_as": "Witness",
          "field_name": null,
          "field_required": null
        }
      ]
    }
  ],
  "message": "EXAMPLE",
  "expires_at": "2099-01-01T12:00:00Z",
  "max_total_credits": 1.5,
  "copy_receiver_ids": [
    "COPY_RECEIVER_ID"
  ],
  "approvers": [
    {
      "id": "APPROVER_ID",
      "verification_method": "Email"
    }
  ],
  "allow_handoff": false,
  "reminder": "weekly",
  "require_scroll_to_end": true,
  "require_signature_image": true,
  "hide_signers": true,
  "hide_signer_count": true
}
```

Response HTTP:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "resource": "assignment",
    "id": "ASSIGNMENT_ID",
    "sender_email": "sender@example.com",
    "method": "collect",
    "expires_at": null,
    "message": "EXAMPLE",
    "signers": [
      {
        "resource": "signer",
        "id": "SIGNER_ID",
        "full_name": "Signatário de exemplo",
        "email": "signer@example.com",
        "whatsapp_phone_number": "+5548999990000",
        "government_id": "39053344705",
        "has_accepted_terms": true,
        "language": null,
        "verification_method": "Email",
        "notification_methods": [
          "Email"
        ],
        "step": 1,
        "notified": true,
        "identity_verification_status": null,
        "completed": false,
        "notification_history": [
          {
            "event": "signature_request",
            "status": "sent",
            "error_code": null,
            "error_message": null,
            "sent_at": "2026-10-28T12:00:00Z",
            "failed_at": null
          }
        ]
      }
    ],
    "copy_receivers": [
      {
        "resource": "signer",
        "id": "COPY_RECEIVER_ID",
        "full_name": "Signatário de exemplo",
        "email": "copy@example.com",
        "whatsapp_phone_number": "+5548999990000",
        "government_id": "39053344705",
        "has_accepted_terms": true,
        "language": null
      }
    ],
    "items": [
      {
        "id": "ITEM_ID",
        "page": {
          "id": "PAGE_ID",
          "number": 1,
          "height": 2100,
          "width": 1275,
          "download_url": "https://api.assinafy.com.br/v1/documents/DOCUMENT_ID/pages/PAGE_ID/download"
        },
        "signer": {
          "resource": "signer",
          "id": "SIGNER_ID",
          "full_name": "Signatário de exemplo",
          "email": "signer@example.com",
          "whatsapp_phone_number": "+5548999990000",
          "government_id": "39053344705",
          "has_accepted_terms": true,
          "language": null
        },
        "field": {
          "resource": "field_definition",
          "id": "FIELD_ID",
          "name": "Assinatura",
          "type": "signature",
          "regex": null,
          "is_pre_defined": true,
          "is_active": true,
          "is_required": true,
          "is_standard": true,
          "is_read_only": false,
          "is_visible": true
        },
        "field_name": null,
        "display_settings": {
          "left": 20,
          "top": 30,
          "width": 100,
          "height": 50,
          "fontSize": 20
        },
        "value": null,
        "completed": false
      }
    ],
    "summary": {
      "signer_count": 1,
      "completed_count": 0,
      "signers": [
        {
          "resource": "signer",
          "id": "SIGNER_ID",
          "full_name": "Signatário de exemplo",
          "email": "signer@example.com",
          "whatsapp_phone_number": "+5548999990000",
          "government_id": "39053344705",
          "has_accepted_terms": true,
          "language": null,
          "completed": false
        }
      ]
    },
    "signing_urls": [
      {
        "signer_id": "SIGNER_ID",
        "url": "https://app.assinafy.com.br/sign/DOCUMENT_ID?email=signer%40example.com",
        "embedded": false
      }
    ],
    "document_id": "DOCUMENT_ID",
    "created_at": "2026-10-28T12:00:00Z",
    "hide_signers": true,
    "hide_signer_count": true
  }
}
```

### Capacidades dos signatários

GET `/documents/DOCUMENT_ID/signer-capacities`, sem body, retorna a capacidade efetiva de cada signatário na ordem do assignment. Antes do envio, `data` é uma lista vazia. A leitura exige acesso ao documento e aceita API key ou OAuth `documents:read`.

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "signer_id": "SIGNER_ID",
      "sign_as": "Witness"
    }
  ]
}
```

### Endpoint de webhook

POST `/accounts/ACCOUNT_ID/webhooks/endpoints`. Request JSON:

```json
{
  "url": "https://example.com/webhooks/assinafy",
  "email": "ops@example.com",
  "events": [
    "document_ready",
    "signer_signed_document"
  ],
  "name": "ERP",
  "is_active": true,
  "signing_enabled": true
}
```

Response HTTP:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "id": "65f1c2a9b3e4d5f60718293a4b5c6d7e",
    "name": "ERP",
    "url": "https://example.com/webhooks/assinafy",
    "email": "ops@example.com",
    "events": [
      "document_ready",
      "signer_signed_document"
    ],
    "is_active": true,
    "signing_enabled": true,
    "secret": "whsec_dGVzdC1rZXk=",
    "created_at": "2026-10-01T12:00:00Z",
    "updated_at": "2026-10-01T12:00:00Z",
    "resource": "activity_event_subscription",
    "is_held": false,
    "held_since": null
  }
}
```

A lista de endpoints retorna o mesmo modelo sem secret em `data: [...]`, sem body de requisição. PUT pode enviar qualquer subconjunto do request acima, por exemplo `{ "is_active": false }`, e retorna o endpoint completo, com secret somente quando habilita assinatura. DELETE não envia body e retorna `{ "status": 200, "message": "", "data": [] }`. GET/POST do segredo não envia body e retorna `{ "status": 200, "message": "", "data": { "secret": "whsec_dGVzdC1rZXk=" } }`.

## Payloads de workspace, consultas e listas

`workspace()` e `accountPath()` usam a consulta abaixo, sem request body. `get()`, `list()` e `envelope('GET', ...)` podem executar a mesma consulta. `list()` percorre os headers de paginação e recusa páginas sobrepostas ou com número inconsistente; `workspace()` retorna somente o objeto do ID selecionado.

```http
GET /v1/accounts?page=1&per-page=50 HTTP/1.1
Host: sandbox.assinafy.com.br
Accept: application/json
X-Api-Key: <ASSINAFY_API_KEY>
```

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "resource": "account",
      "id": "ACCOUNT_ID",
      "name": "Workspace de exemplo",
      "primary_color": "aabbcc",
      "secondary_color": "112233",
      "notification_sender_type": "Account",
      "require_mfa": false,
      "roles": [
        "owner"
      ],
      "is_delete_allowed": true,
      "created_at": "2026-10-01T12:00:00Z"
    }
  ]
}
```

`post()` envia o JSON descrito pela ação; `upload()` envia o multipart descrito acima e retorna o Document exemplificado em `get_document`, sem assignment e has_contract no upload. `envelope()` admite as mesmas requisições, preservando os headers. `binary()` retorna bytes do PDF/ZIP escolhido, sem payload JSON; uma resposta JSON/HTML é rejeitada em vez de ser tratada como arquivo.

GET `/accounts/ACCOUNT_ID` também pode retornar `limits: {"webhook_endpoints": 1}` (ou 3), ausente na lista de contas. Use `?expand=signing_features` para receber `"signing_features":{"DigitalCertificate":true,"VerificationIdDocumentFaceMatchBasic":true,"WhatsappNotification":true,"Embed":true,"Teams":true}` conforme o plano.

As listas `documents` e `signers` retornam `data: [...]` contendo os modelos completos de `get_document` e `create_signer`. Query comum: `page=1&per-page=50`. Campos usam também `include_standard=1`.

| Lista | Request sem body | Modelo HTTP de cada item |
|---|---|---|
| `documents` | GET `/accounts/ACCOUNT_ID/documents` | Document, conforme get_document |
| `signers` | GET `/accounts/ACCOUNT_ID/signers` | Signer, conforme create_signer |
| `templates` | GET `/accounts/ACCOUNT_ID/templates` | Template abaixo |
| `fields` | GET `/accounts/ACCOUNT_ID/fields?include_standard=1` | Field abaixo |
| `template_roles` | GET de templates; selecionar TEMPLATE_ID | Template.roles, excluindo Editor |
| `editor_fields` | GET de templates; selecionar TEMPLATE_ID | Template.pages[].fields dos papéis Editor, deduplicados por field_id |
| `document_pages` | GET `/documents/DOCUMENT_ID` | Document.pages, com verificação de workspace |

Todas as variantes de `loadOptions()` retornam a mesma forma pública:

```json
[
  {
    "value": "RESOURCE_ID",
    "label": "Nome apresentado"
  }
]
```

Template completo do modelo de lista; `default_document_tags` é retornado somente na consulta individual do serviço, como `[{"id":"TAG_ID","name":"Exemplo","color":null}]`:

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "resource": "template",
      "id": "TEMPLATE_ID",
      "team_id": null,
      "name": "Modelo de exemplo",
      "document_name": "Contrato de exemplo",
      "message": "Confira antes de assinar.",
      "status": "Ready",
      "pages": [
        {
          "id": "PAGE_ID",
          "number": 1,
          "height": 2100,
          "width": 1275,
          "download_url": "https://sandbox.assinafy.com.br/v1/templates/TEMPLATE_ID/pages/PAGE_ID/download",
          "fields": [
            {
              "id": "PLACEMENT_ID",
              "field_id": "FIELD_ID",
              "role_id": "ROLE_ID",
              "label": "Assinatura",
              "display_settings": {
                "left": 69,
                "top": 282,
                "width": 421,
                "height": 45.86,
                "fontSize": 22
              },
              "created_at": "2026-10-01T12:00:00Z",
              "updated_at": "2026-10-01T12:00:00Z"
            }
          ]
        }
      ],
      "roles": [
        {
          "id": "ROLE_ID",
          "name": "Cliente",
          "assignment_type": "Signer",
          "created_at": "2026-10-01T12:00:00Z",
          "updated_at": "2026-10-01T12:00:00Z"
        }
      ],
      "tags": [
        {
          "id": "TAG_ID",
          "name": "Exemplo",
          "color": "ff8800"
        }
      ],
      "created_at": "2026-10-01T12:00:00Z",
      "updated_at": "2026-10-01T12:00:00Z"
    }
  ]
}
```

Field de assinatura na lista

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "id": "FIELD_ID",
      "name": "Assinatura",
      "type": "signature",
      "regex": null,
      "is_pre_defined": true,
      "is_active": true,
      "is_required": true,
      "is_standard": true,
      "is_read_only": false,
      "is_visible": true
    }
  ]
}
```

## Payloads dos helpers legados e do catálogo

`getSubscription()` usa GET sem body. `registerSubscription()` envia o objeto abaixo por PUT `/accounts/ACCOUNT_ID/webhooks/subscriptions`, após consultar configuração e catálogo. O endpoint mais antigo é o alvo dessa API.

```json
{
  "url": "https://receiver.example.com/webhooks/assinafy",
  "email": "ops@example.com",
  "events": [
    "document_ready"
  ],
  "is_active": true
}
```

Resposta HTTP completa; o helper mantém os campos retornados pelo serviço, inclusive `updated_at`, com os campos de configuração e pausa expostos em Subscription:

```json
{
  "status": 200,
  "message": "",
  "data": {
    "url": "https://receiver.example.com/webhooks/assinafy",
    "email": "ops@example.com",
    "events": [
      "document_ready"
    ],
    "is_active": true,
    "updated_at": "2026-10-01T12:00:00Z",
    "is_held": false,
    "held_since": null
  }
}
```

Se o serviço retornar `data: null`, `getSubscription()` retorna null. O catálogo consultado na validação usa GET `/webhooks/event-types`, sem body:

```json
{
  "status": 200,
  "message": "",
  "data": [
    {
      "id": "document_ready",
      "description": "Documento certificado após assinaturas e revisões exigidas."
    }
  ]
}
```

Os schemas completos e os envelopes de cada operação suportada estão em [contract.json](../src/contract.json). Campos livres como display_settings e payload preservam os valores do serviço. Os helpers não convertem objetos livres em um modelo inventado.
