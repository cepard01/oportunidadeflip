# oportunidadeflip

Automação de ofertas para o grupo *oportunidade de flip* e para o privado do dono, com um bot de mensagens (Baileys) e uma API/MCP para o **Muse** pesquisar e responder pedidos.

Pilha: **Node.js 24 (ESM) + Express 5 + Baileys 7 (WhatsApp Web via WebSocket) + SQLite nativo (`node:sqlite`) + MCP (Streamable HTTP)**. Sem Chromium e sem Make.

## O que o sistema faz

1. Conecta na conta de mensagens pelo **Baileys** (`baileys@7.2.4`), sessão persistida em SQLite (`WHATSAPP_AUTH_PATH`).
2. Escuta mensagens do grupo configurado (`WHATSAPP_GROUP_JID`) e do privado do dono (`OWNER_NUMBER`).
3. No grupo, exige menção ao bot (`@zip`, `@<número do bot>` ou `mentionedJid`). No privado, só aceita mensagens do número do dono (menção opcional).
4. Enfileira o pedido na tabela `inbox` (contrato `id`, `texto`, `origem`, `criado_em`, `status`, `resposta`).
5. Responde **"buscando"** uma única vez por pedido e registra um evento `pedido` para o Muse.
6. O Muse consome os eventos por **MCP** (`listar_eventos`, `aguardar_eventos`) ou **REST** (`GET /api/events`), pesquisa as ofertas e chama `responder_pedido`/`POST /api/pedidos/:id/responder`. O sistema entrega a resposta no mesmo chat de origem.

O Muse não recebe nenhum dado de chat, telefone ou identificadores internos: só pedidos, ofertas e eventos.

## Comandos do bot (prefixo `/`)

Funcionam no grupo (sem precisar de menção) e no privado do dono:

| Comando | O que faz |
|---|---|
| `/buscar <texto>` | Pede uma busca personalizada (aliases `/pedido`, `/pesquisar`). |
| `/ajuda` | Lista os comandos (aliases `/help`, `/comandos`, `/start`). |
| `/ping` | Responde `pong`. |
| `/hora` | Data e hora atuais (America/Sao_Paulo). |
| `/calc <expressão>` | Calculadora sem `eval` (`+ - * / % ^` e parênteses). |
| `/dado [NdM]` | Rola dados, ex.: `/dado 2d6` (padrão `1d6`). |
| `/escolher a \| b \| c` | Sorteia uma opção. |
| `/senha [tamanho]` | Gera senha forte (8–64, padrão 16). |
| `/uuid` | Gera um UUID v4. |
| `/base64 [encode\|decode] <texto>` | Codifica/decodifica Base64. |
| `/hash <texto>` | SHA-256 do texto. |
| `/contar <texto>` | Conta caracteres, palavras e linhas. |
| `/inverter <texto>` | Inverte o texto. |

Comandos administrativos, só no privado do dono: `/status`, `/pedidos [status]`, `/eventos [n]`, `/id`.

## Arquitetura

```
src/
  server.js               bootstrap: banco, gateway Baileys, watchdog, Express, dispatcher
  app.js                  rotas Express (/health, /webhook, /admin, /api, /mcp, /mcp/ui)
  config.js               env -> config tipada, sem segredos no código
  logger.js               log JSON por linha
  db/index.js             abre SQLite (node:sqlite) + schema v2 (inbox, offers, api_keys, events, kv)
  db/inboxRepo.js         fila de pedidos (enqueue idempotente, claim, complete, fail)
  db/offersRepo.js        histórico de ofertas enviadas
  db/eventsRepo.js        fila persistente de eventos (seq incremental para o Muse)
  db/apiKeysRepo.js       chaves de API (armazena apenas SHA-256)
  db/chatMap.js           ids opacos de chat (nunca expostos ao Muse)
  domain/mentions.js      detecção de menção @zip / JID do bot
  domain/offers.js        validação e formatação de ofertas
  domain/spoof.js         heurística de prompt injection (defesa em profundidade)
  baileys/client.js       cria socket Baileys + useSqliteAuthState (sessão)
  baileys/waGateway.js    conexão, reconexão, envio de texto, identidade do bot
  baileys/extract.js      extrai texto/menções/edição de mensagens Baileys
  baileys/watchdog.js     força reconexão se o socket ficar inativo
  baileys/pairing.js      pareamento por código de 8 dígitos
  worker/handler.js       mensagens recebidas -> fila + evento + ack
  worker/events.js        serviço de eventos + dispatcher de webhook opcional
  mcp/tools.js            ferramentas MCP (pedidos, ofertas, eventos)
  mcp/router.js           JSON-RPC MCP (tools + resource eventos://stream/SSE)
  mcp/ui.js               interface de recepção de eventos
  routes/api.js           API REST para o Muse
  routes/apiAuth.js       autenticação Bearer (chave dinâmica ou MCP_API_KEY)
  routes/admin.js         observabilidade do dono (ADMIN_TOKEN)
  routes/webhook.js       POST /webhook/cepo (contrato antigo do Make)
  routes/health.js        GET /health (health check do Render)
scripts/
  baileys-pair.js         gera código de pareamento (sem QR)
  api-key.js              cria/lista/revoga chaves de API do Muse
docs/MUSE.md              guia de integração do Muse (MCP + REST)
```

## Configuração

Copie `.env.example` para `.env` e preencha. Nunca commite `.env`.

| Variável | Descrição |
|---|---|
| `PORT`, `HOST` | porta/host do servidor (Render define `PORT`). |
| `SUPABASE_DB_URL` | Postgres do Supabase (use a URL do pooler). Persiste a sessão do WhatsApp e o banco da aplicação no plano Free do Render. |
| `DB_SNAPSHOT_INTERVAL_MS` | intervalo dos snapshots do SQLite da aplicação para o Supabase (padrão `30000`). |
| `DATABASE_PATH` | SQLite do sistema (efêmero no Render Free; restaurado do Supabase no boot). |
| `WHATSAPP_AUTH_PATH` | SQLite da sessão Baileys, usado só sem `SUPABASE_DB_URL`. **Trate como senha da conta.** |
| `WHATSAPP_ENABLED` | `false` para subir só a API (sem conectar às mensagens). |
| `WHATSAPP_GROUP_JID` | grupo monitorado (padrão `120363415959856970@g.us`). |
| `OWNER_NUMBER` | número do dono que pode usar o bot no privado (padrão `5521990942808`). |
| `BOT_MENTION` / `BOT_ACK_TEXT` | menção que dispara o bot (`@zip`) e resposta imediata (`buscando`). |
| `MCP_ENABLED` | `false` desabilita `/api` e `/mcp`. |
| `MCP_API_KEY` | chave estática opcional para `/api` e `/mcp`. |
| `MCP_PUBLIC_URL` | URL pública do serviço (anunciada ao Muse). |
| `WEBHOOK_TOKEN` | token do webhook legado `/webhook/cepo`. Em produção é obrigatório. |
| `ADMIN_TOKEN` | token de `/admin/*`. Sem ele, o admin responde 503. |
| `EVENT_WEBHOOK_URL`, `EVENT_WEBHOOK_TOKEN` | push opcional de eventos para um endpoint do Muse (com retry/backoff). |
| `BAILEYS_LOG_LEVEL` | `silent` (padrão), `warn`, `debug`, `trace`. |

## Rodando localmente

```bash
npm ci
cp .env.example .env         # preencha as chaves
npm run pair -- 5521999999999   # código de 8 dígitos (WhatsApp > Aparelhos conectados > Vincular com código)
npm run dev                     # sobe servidor + conexão (QR também aparece no log sem sessão)
npm run apikey create muse       # gera a chave do Muse (guarde o token)
npm test                        # 72 testes
```

Sem `pair`: rode `npm run dev` e escaneie o QR que aparece no log.

## API e MCP

- REST: `GET /api/pedidos`, `GET /api/pedidos/next`, `POST /api/pedidos/:id/claim`, `POST /api/pedidos/:id/responder`, `POST /api/pedidos/:id/falhar`, `POST /api/ofertas`, `GET /api/events?after=<seq>`.
- MCP: `POST /mcp` (JSON-RPC: `initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `resources/subscribe`), `GET /mcp` (stream SSE) e `/mcp/ui` (interface de recepção).
- Autenticação: `Authorization: Bearer <chave>` (ou `x-api-key`).
- Detalhes para o Muse: [`docs/MUSE.md`](docs/MUSE.md).

### Privacidade

- O Muse nunca recebe JIDs, números, nomes de remetentes ou a palavra "WhatsApp"; a API só devolve pedidos, ofertas e eventos.
- Respostas vão para a origem do pedido; ofertas avulsas vão para o grupo. O Muse não escolhe destinatários.
- O privado do bot funciona apenas para `OWNER_NUMBER`.
- O texto de pedidos é tratado como conteúdo de usuário (a heurística `spoof.js` marca possíveis prompt injections como defesa em profundidade).

## Deploy no Render (plano Free) com Supabase

O plano Free do Render não tem disco persistente. Para a sessão do WhatsApp e os dados sobreviverem a deploys, a persistência fica no **Supabase** (Postgres):

1. Crie um projeto em [supabase.com](https://supabase.com) (plano Free).
2. Copie a **connection string do POOLER COMPARTILHADO** (Database → Connection string → aba **Session pooler**, porta `5432`). **Não use a "Direct connection" nem o "Dedicated pooler": no plano Free elas são IPv6-only e o Render Free não alcança IPv6.** Formato: `postgresql://postgres.<ref>:<SENHA>@aws-0-<regiao>.pooler.supabase.com:5432/postgres`.
3. Suba o Web Service (`render.yaml` já está no plano `free`): Build `npm ci`, Start `npm start`, Health check `/health`.
4. Defina os segredos: `SUPABASE_DB_URL`, `MCP_API_KEY`, `WEBHOOK_TOKEN`, `ADMIN_TOKEN` (e `EVENT_WEBHOOK_*` se usar).
5. No primeiro boot, rode `npm run pair -- 5521979880921` no Shell do Render (ou escaneie o QR do log). O pareamento é gravado no Supabase e **não se perde** nos próximos deploys.

Como funciona: as credenciais e chaves do Baileys são gravadas direto no Postgres (`wa_auth_creds`, `wa_auth_keys`); o SQLite da aplicação é enviado ao Supabase a cada 30 s e no shutdown, e restaurado no boot (`app_state`). As tabelas são criadas automaticamente.

Se preferir o plano `starter` com disco, basta mantermos `DATABASE_PATH`/`WHATSAPP_AUTH_PATH` em `/var/data` e omitir `SUPABASE_DB_URL`.

Observação: o **Baileys é não oficial** e o uso pode levar ao banimento do número; use um número dedicado ao bot.
