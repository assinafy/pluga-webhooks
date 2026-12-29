# Configuração na Pluga

## Dados da conexão

| Campo | Valor |
|---|---|
| Aplicação | `https://app.assinafy.com.br` |
| API | `https://api.assinafy.com.br/v1` |
| Autenticação HTTP | Header `X-Api-Key` com a chave da sua conta |
| Workspace | `accountId`: ID do workspace escolhido em `GET /accounts` |
| Tipo de conteúdo | `application/json` para as receitas deste kit |
| Basic Auth | Deixar vazio |

Crie ou selecione uma chave nas configurações da Assinafy. Insira-a apenas no campo de headers da conexão/requisição Pluga. O histórico de execução da Pluga pode exibir o header configurado em texto: restrinja acesso às automações e não compartilhe logs ou screenshots desses campos. Não coloque a chave no endereço, corpo do webhook, modelo de resposta, planilha ou receita compartilhada. O ID do workspace aparece em `data[].id` na resposta de `GET /accounts`; confirme o nome antes de selecioná-lo.

Para a configuração manual por chave, use X-Api-Key. OAuth2 com PKCE e Bearer também está disponível no cliente de referência; a conexão precisa implementar consentimento e renovação. Consulte o fluxo completo no [README](../README.md).

## Pluga → Assinafy

1. Escolha a origem da automação. Para o teste inicial, use **Pluga Webhooks → Notificação recebida**, com dados fictícios.
2. Adicione **HTTP Request → Enviar uma mensagem via HTTP Request** como ação. A ação antiga de Webhooks foi validada para GET e criação de signatário com campos simples; use HTTP Request para corpos com arrays.
3. Use o método e o caminho de `recipes/requests.json`, precedido pela URL da API. Substitua `{accountId}`, `{documentId}` e `{templateId}` pelos IDs selecionados. Esses marcadores são explicativos; não são tags nativas da Pluga.
4. Configure `X-Api-Key` e `Accept: application/json`. Para JSON, configure também `Content-Type: application/json`. Mescle os headers específicos da receita; substitua `<UNIQUE_DOCUMENT_REQUEST_KEY>` por uma chave persistida e diferente para cada documento pretendido.
5. Em **Tipo de preenchimento dos campos da requisição**, selecione **Preencher campos com um JSON**. Cole o objeto completo no campo **Corpo da requisição (JSON)** e configure **Cabeçalhos (JSON)** como um objeto contendo `X-Api-Key`, `Accept` e `Content-Type`. Preserve arrays e objetos; `signers` precisa ser uma lista de objetos, não uma string contendo JSON. Confirme o corpo efetivamente enviado no teste do construtor antes de ativar etapas com envio de convites.
6. Quando houver etapas seguintes, informe o `response_model` da receita. No envelope da Assinafy, o ID criado está em **`data.id`**. O histórico da ação Webhooks da Pluga adicionou outro nível `data`; nele o ID aparece em `data.data.id`. Selecione o campo pela estrutura observada no retorno da ação escolhida.
7. Teste e confira o registro em Assinafy e o histórico da automação antes de ativar.

### Criar signatário

`POST /accounts/{accountId}/signers`

| Chave | Tipo | Regra |
|---|---|---|
| `full_name` | texto | Nome completo, obrigatório |
| `email` | texto | E-mail válido |
| `whatsapp_phone_number` | texto | Opcional, formato E.164 como `+5548999990000` |

Informe o contato necessário antes de solicitar assinatura; o cadastro aceita somente o nome. Para testes use e-mail sob seu controle. Criar um signatário não solicita assinatura. E-mail duplicado pode retornar HTTP 400; procure o signatário existente antes de criar novamente.

### Criar documento a partir de modelo

`POST /accounts/{accountId}/templates/{templateId}/documents`

- Selecione um modelo pronto no mesmo workspace (`GET /accounts/{accountId}/templates`).
- Mapeie ao menos uma entrada em `signers` para cada papel Signer; vários contatos podem assinar no mesmo papel: `role_id` do modelo e `id` do signatário existente, ou `email` e `name` para resolução/criação inline, com `whatsapp_phone_number` quando o canal for Whatsapp. CopyReceiver é opcional.
- Preencha todos os campos do editor com valores não vazios; use `editor_fields: [{"field_id":"ID_DO_CAMPO","value":"VALOR"}]`. Remova esse campo se o modelo não tiver campos do editor.
- A receita usa verificação e notificação por `Email`. `Whatsapp`, `DigitalCertificate` (A1/A3) e `IdDocumentFaceMatchBasic` (biometria) também são aceitos; canais, requisitos de CPF/CNPJ e revisão estão em [API.md](API.md#verificação-e-notificação).
- Use `Idempotency-Key` persistente por recurso ao criar signatário, enviar por modelo ou solicitar assinaturas; `max_total_credits` limita a cobrança à última estimativa. `embedded` por signer aceita Email/Whatsapp; o backend emite a sessão de iframe conforme [API.md](API.md#assinatura-incorporada).
- `name`, `message`, `team_id`, `expires_at` e `tags` são opcionais. Use ISO 8601 ou segundos Unix, pelo menos uma hora à frente. A equipe do modelo prevalece. Cada papel Signer aceita `sign_as`.
- **Esta chamada cria o documento e inicia o fluxo de assinatura em segundo plano.** A resposta inicial é uploaded/assignment null; acompanhe pending_signature/assignment_created ou failed/document_processing_failed. Use somente destinatários autorizados no teste.

Os IDs ilustrativos em `recipes/requests.json` devem ser substituídos por IDs do workspace. O HTTP Request oferece um corpo JSON completo. A execução real com `signers`, `notification_methods` e `tags` foi aprovada em 2026-10-04, com documento assinado e certificado; veja `TESTING.md`.

### Solicitar assinaturas de documento existente

`POST /documents/{documentId}/assignments`

Leia antes `GET /documents/{documentId}`. Confirme `data.account_id`, ausência de uma solicitação existente e estado compatível. Use `method: "virtual"` e `signers: [{"id":"ID_DO_SIGNATARIO", "verification_method":"Email", "notification_methods":["Email"], "sign_as":"Witness"}]`; omita `sign_as` para assinatura comum. Depois do envio, GET `/documents/{documentId}/signer-capacities` confirma as capacidades efetivas na ordem do assignment.

O modo `collect` identifica os signatários pelos campos posicionados. Em duas capacidades, informe `sign_as` nos dois registros e em cada campo. Use `copy_receiver_ids` para cópias. Os campos `approvers`, `allow_handoff`, `reminder` e `require_scroll_to_end` controlam a aprovação, transferência, lembretes e rolagem; `require_signature_image`, `hide_signers` e `hide_signer_count` controlam a imagem da assinatura e a privacidade entre signatários. As receitas `signer_replacement_preview` e `replace_signer` trocam um signatário pendente. Consulte [regras e payloads](API.md#prazos-contatos-e-ordem-de-assinatura).

Para [agendar](API.md#agendamento), preencha `send_at` em `schedule_assignment` ou `schedule_envelope`. Guarde `data.id` e consulte antes de reagendar. Em OAuth, inclua os [escopos das leituras e escritas](API.md#oauth2).

### Consultar documento / listas

Use `GET /documents/{documentId}` para verificar o estado real e o workspace. Trate URLs de artefatos como endpoints autenticados, não como links públicos prontos para compartilhar.

Para **Nova requisição na API**, listas usam chave de dados `data` e chave única `id` (`document_id` para contratos CLM). `page=1&per-page=50` é apenas uma página. Não anuncie leitura de todos os registros sem testar paginação. Deduplicar somente por documento não identifica todas as mudanças de status; prefira notificações recebidas para eventos de assinatura.

## Assinafy → Pluga

1. Crie o gatilho **Pluga Webhooks → Notificação recebida** e use **Conectar nova conta** para gerar sua URL privada.
2. Configure o modelo com `examples/document-ready.json` ou capture um evento real. O exemplo é fictício e não prova uma entrega.
3. Consulte **`GET /accounts/{accountId}/webhooks/subscriptions` antes de mudar qualquer configuração**. O path legado atua no endpoint mais antigo. Para configurar uma integração adicional, consulte GET /accounts/{accountId}/webhooks/endpoints e cadastre por POST uma URL própria; o limite é um endpoint gratuito ou até três nos planos pagos. Preserve os endpoints dos outros integradores.
4. Configure a inscrição pela Assinafy ou pela receita `register_subscription`, uma única vez na instalação. Ela envia `url`, `email`, `events` e `is_active: true`. Escolha os eventos em `GET /webhooks/event-types`. Não inclua essa chamada em cada execução da automação.
5. Filtre `account_id` pelo workspace esperado e `event` pelo evento desejado. Para conclusão de todas as assinaturas, use `document_ready`; para cada assinatura, `signer_signed_document`.
6. No evento de documento, use **`object.id`** como ID do documento. O **`id` superior é o ID da atividade**, não do documento. O objeto de `signer_created` é um signatário, e eventos de modelo trazem um modelo.
7. Consulte novamente o documento na API antes de executar ações que dependam do estado. `document_ready` é emitido após a certificação e as revisões de identidade necessárias. A entrega do evento por si só não garante que o PDF certificado já esteja disponível. Aguarde confirmação de `certificated`/artefato disponível para baixá-lo.
8. Verifique em `GET /accounts/{accountId}/webhooks` a entrega (`delivered`, `http_status`) e, na Pluga, a execução do passo de destino. Um HTTP 2xx da recepção não demonstra que toda a automação terminou.

O evento real também pode incluir dados pessoais do usuário em `subject` e metadados em `origin`. Não repasse o envelope completo para destinos adicionais; mapeie apenas os campos necessários e preserve a confidencialidade dos logs.

O envelope contém `id`, `event`, `account_id`, `created_at` (Unix em segundos), `subject`, `object`, `payload`, `origin` e `message`. Campos adicionais devem ser tolerados. Um evento pode ser repetido ou chegar fora de ordem. Use `account_id + ":" + id` como chave em armazenamento persistente antes de efeitos duplicáveis; a presença dessa chave no helper não implementa deduplicação na Pluga.

A API suporta Standard Webhooks: crie o endpoint com signing_enabled e guarde o secret da resposta, inclusive com OAuth. Listas/consultas não retornam esse segredo; somente API key pode consultá-lo depois; OAuth com webhooks:write também pode rotacioná-lo. PUT que habilita assinatura retorna o novo segredo uma vez. Verifique corpo original, webhook-id, webhook-timestamp e webhook-signature antes de usar o evento. O cliente inclui verifyWebhookSignature. Se a Pluga não permitir essa verificação, use um receptor seu para verificar antes de encaminhar. Mantenha a URL privada e confirme o objeto por GET autenticado. A API tenta entregar até seis vezes, cerca de dez minutos entre tentativas, para conexão/timeout, 408, 429 e 5xx. Dez falhas consecutivas pausam o endpoint; consulte is_held/held_since e o histórico com attempt/kind/will_retry.

## Contratos CLM

Use as receitas list_contracts, get_contract, update_contract, get_contract_family, renew_contract e terminate_contract. Os termos pertencem a um documento existente e usam document_id como chave. Para aditivos, use link_contract_amendment no documento do instrumento. Preserve arrays/objetos e copie updated_at da consulta antes de alterar termos; 409 exige reconciliação. O [fluxo de CLM](CONTRACTS.md) contém todos os requests/responses e eventos.

## Envelopes

Use as receitas estimate_envelope e create_envelope para agrupar PDFs já processados. Preserve o header Idempotency-Key por envio pretendido e consulte cada documento após os eventos. As receitas de consulta, alteração, lembrete, cancelamento e download estão no [fluxo de envelopes](ENVELOPES.md).

## PDF, erros e recuperação

Upload Assinafy exige `multipart/form-data` com arquivo binário; URL e base64 enviados em JSON não substituem o arquivo. O cliente local possui `upload()`/`binary()` para diagnóstico, mas o transporte equivalente dentro da Pluga ainda não foi validado. Não é necessário hospedar um conversor para trabalhar com modelos já existentes.

HTTP 401: confira a chave; 403: permissões/workspace; 400/422: campos; 429: respeite `Retry-After`. Em timeout ou HTTP 5xx após POST/PUT, confira primeiro se o efeito ocorreu. Não reenvie automaticamente uma criação ou convite. O cliente local nunca repete gravações; o comportamento de reexecução da Pluga deve ser confirmado na aceitação.

## Fontes

- [Guia oficial Pluga Webhooks](https://pluga.zendesk.com/hc/pt-br/articles/360007678434-Pluga-Webhooks-Como-criar-automatiza%C3%A7%C3%B5es-com-ferramentas-n%C3%A3o-integradas-%C3%A0-Pluga)
- [Documentação Assinafy](https://api.assinafy.com.br/v1/docs), seções Authentication, Webhooks e Webhook Payloads.
- [Contrato OpenAPI Assinafy](https://api.assinafy.com.br/v1/docs/openapi.json), consultado em 2026-12-29.

- [HTTP Request: corpo e cabeçalhos JSON](https://pluga.co/ferramentas/http-request/integracao/), consultado em 2026-10-04. Recurso Premium; a conta de teste usa o período de experimentação.
