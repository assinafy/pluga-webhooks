# Testes e operação

## Verificações locais

```sh
npm ci
npm run check
npm run contract
npm run test:coverage
```

`check` executa lint/sintaxe, typecheck estrito, build e testes Node.js. A suíte usa transporte simulado e bloqueia acesso real à rede: não cria documentos, modifica endpoints ou envia convites. Os cenários cobrem API key/OAuth, isolamento de workspace/ambiente, recusa de criação de workspace, todas as ações/listas, capacidades `sign_as`, geometria collect, Email/WhatsApp/DigitalCertificate/IdDocumentFaceMatchBasic, combinações de canais em template/virtual/collect, CPF/CNPJ, revisão de identidade, limites, paginação, redirects, resultados desconhecidos de escrita, PKCE, refresh, revogação, segredo retornado na criação, endpoints múltiplos, assinaturas Standard Webhooks, eventos de prazo/lembrete/falha de entrega, rotação OAuth, signatários inline, termos/aditivos CLM, paginação por document_id, conflitos e eventos de contrato, teto de créditos, chave de idempotência, embedded, expansões de documentos/famílias, transição de segredos e recusa de refresh sem rotação, criação idempotente de envelopes, operações de gerenciamento/ZIP e rejeição de bodies JSON/multipart ambíguos.

Use releases corrigidos das linhas suportadas: Node.js 22.24.0+, 24.24.0+ ou 26.15.0+. A matriz da CI resolve o patch mais recente de cada major.

`contract` lê o OpenAPI público e verifica requests/responses, schemas referenciados, endpoints auxiliares, receitas, parâmetros, catálogo de eventos e autenticação. Também pode receber um arquivo local:

```sh
node scripts/audit-contract.mjs /caminho/openapi.json
```

A cobertura mede os arquivos compilados do cliente. Cobertura alta não comprova entrega de mensagem, funcionamento de hardware A3 ou comportamento de um destino externo.

## Smoke test somente de leitura

Forneça `ASSINAFY_ENVIRONMENT=sandbox` ou `production`, `ASSINAFY_ACCOUNT_ID` e exatamente uma credencial: `ASSINAFY_API_KEY` ou `ASSINAFY_ACCESS_TOKEN`. Opcionalmente informe `ASSINAFY_DOCUMENT_ID`.

```sh
npm run smoke
```

O script lê workspace, inscrição legada, endpoints, catálogo de eventos e listas de documentos, templates e contatos. Com document ID, consulta o documento expandido. Não grava dados, expõe URLs privadas nem imprime registros de clientes. Para OAuth, conceda account:read, documents:read e templates:read.

## Aceitação em sandbox

1. Use workspace e registros exclusivamente de teste.
2. Execute o smoke e confirme acesso ao workspace correto.
3. Crie um contato fictício e confirme o ID retornado; a criação não envia convite.
4. Envie um PDF sem efeito legal por multipart, consulte até metadata_ready e confira páginas/download original.
5. Teste criação por modelo e assignments com os papéis e contatos corretos. Em um assignment, envie `sign_as`, consulte `/signer-capacities` e confirme a ordem e o valor padrão `Sign`. Enviar assinatura notifica destinatários: use somente destinatários autorizados. Sem essa autorização, use a suíte local para Email/WhatsApp/certificados.
6. Configure seu próprio endpoint em slot disponível; preserve outros endpoints. Confirme segredo, assinatura do corpo original, timestamp e mensagem inválida rejeitada.
7. Confira delivery history e execução no destino; HTTP 2xx no receptor não prova que a automação terminou.
8. Repita o evento e teste a reserva persistente antes de ativar efeitos duplicáveis.

A1/A3 exigem assinatura na interface do signatário com certificado ICP-Brasil correspondente ao CPF/CNPJ. Um token OAuth ou API key não substitui certificado, senha, extensão Web PKI ou hardware A3. Para validar o documento final, confirme certificated/artefatos e faça validação criptográfica do PAdES quando esse for o requisito do processo.

Biometria exige CPF válido, recurso ID Document + Face Match e captura consentida pelo próprio signatário. Teste aprovação direta, falha e revisão: InReview permite assinatura, pending_identity_review bloqueia certificação, aprovação de todas as revisões libera o arquivo e rejeição cancela o documento. Consulte o catálogo do ambiente antes de registrar eventos de identidade; sandbox e produção podem disponibilizar recursos em momentos diferentes. Não use dados biométricos ou destinatários reais sem autorização.

Confirme a leitura de duas capacidades para um contato em `virtual` e um campo por capacidade em `collect`. Repita um assignment com a mesma chave e confirme o mesmo ID, sem novo convite. Confira aprovação, transferência, substituição, rolagem e signatários ocultos com o plano adequado. O plano gratuito tem limite diário de convites por e-mail; em HTTP 429, aguarde `Retry-After`. Compare o histórico de notificações com os eventos de entrega e abertura. Para agendamentos, verifique a lista pelo documento e cancele enquanto estiver pendente. Valide o envio antecipado em um pedido separado e confirme o ID criado.

## Aceitação CLM

Use somente documentos e contratos de teste. Cadastre termos, consulte a lista/família, altere com updated_at e confirme 409 com uma versão antiga. Vincule um aditivo e confirme que o pai só muda após certificated. Teste renovação com term atual, recusa do term antigo e encerramento. Leia os eventos document_contract_* e confirme recuperação por updated_at. Produção e sandbox podem disponibilizar CLM em momentos diferentes.

## Aceitação de envelopes e Embed

Use PDFs sintéticos processados e contatos autorizados. Estime, crie com chave persistida e confirme que o replay explícito retorna o mesmo envelope; consulte, reordene e altere a mensagem. Adicione e retire um documento, confira atividades/ZIP e as expansões envelope_id/envelope. Teste conflitos, teto de créditos e resultados desconhecidos sem replay automático. Para Embed, crie uma origem própria, envie embedded true e emita a sessão no backend; complete a verificação e assinatura dentro da origem permitida, consulte certificated e confira os artefatos. Cancele/exclua somente os registros criados pelo teste e remova sua origem temporária. Scripts e resultados de execução ficam em artifacts/, sem commit.

## Aceitação OAuth

Registre uma aplicação de teste com callback HTTPS. Um Cloudflare Quick Tunnel pode expor apenas o handler de callback em loopback durante o teste. Não exponha arquivos locais, tokens ou um servidor genérico de diretório.

Teste PKCE S256, state/issuer, código de uso único, leitura autenticada e workspace correto. Para refresh, solicite offline_access com autorização do usuário, serialize a renovação e persista o token rotacionado. Revogue a conexão ao concluir e confirme 401 usando o access token revogado. Feche o túnel; sua URL temporária deixa de funcionar e precisa ser substituída por callback estável antes de produção.

## Configuração da Pluga

`node scripts/send-fixture.mjs` envia o evento fictício de `examples/document-ready.json` ao receptor configurado em `.secrets/webhook.json`, formato `{"url":"URL_PRIVADA_DA_PLUGA"}`. Use permissão 0600. Esse script só deve ser executado no fluxo de teste: uma automação ativa pode transformar um evento fictício em efeitos reais. O retorno 2xx comprova apenas recepção.

As execuções de produção de 2026-10-04 estão registradas em [live-acceptance.json](evidence/live-acceptance.json): documento existente/virtual e template/collect terminaram assinados e certificados, com entregas de webhook e downloads. Esse registro histórico não comprova os novos fluxos OAuth nem Email/WhatsApp/A1/A3 atuais. Upload/download nativos na Pluga e armazenamento persistente de deduplicação dependem da configuração do integrador.

## CI e release

GitHub Actions executa os checks em Node.js 22, 24 e 26, valida documentação e o contrato público da API. Nenhum segredo de workspace é necessário no CI. Uma indisponibilidade do OpenAPI impede o check de contrato e deve ser resolvida antes do release.

Atualize package.json/package-lock.json com a versão compatível com a mudança, execute os checks e crie a tag `vVERSÃO` no commit aprovado. Somente depois de autorização explícita, faça push do commit e da tag, confira o SHA do workflow e aguarde todas as execuções terminarem. Não publique credentials, artefatos locais, AGENTS.md ou CLAUDE.md.
