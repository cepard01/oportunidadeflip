import express from 'express';
import { createHealthRouter } from './routes/health.js';
import { createWebhookRouter } from './routes/webhook.js';
import { createAdminRouter } from './routes/admin.js';
import { createApiAuth } from './routes/apiAuth.js';
import { createApiRouter } from './routes/api.js';
import { createMcpRouter } from './mcp/router.js';
import { createToolExecutor } from './mcp/tools.js';
import { renderUiPage } from './mcp/ui.js';
import { createPairPageRouter } from './routes/pairPage.js';
import { createMediaRouter } from './routes/media.js';
import { createApikeyPageRouter } from './routes/apikeyPage.js';

/**
 * Monta a aplicação Express (sem abrir porta) — usada pelo server.js e pelos testes.
 *
 * Rotas:
 *  /health          público (health check)
 *  /webhook/cepo    legado: {"mensagem": "..."} -> envia ao grupo (WEBHOOK_TOKEN)
 *  /admin/*         observabilidade do dono (ADMIN_TOKEN)
 *  /api/*           REST para o Muse (chave de API / MCP_API_KEY)
 *  /mcp             MCP Streamable HTTP (mesma chave)
 *  /mcp/ui          interface de recepção de eventos (mesma chave; abre em outra aba/aparelho)
 */
export function createApp({
  config,
  inbox,
  offers,
  events,
  eventsService,
  chatMap,
  apiKeysRepo,
  mediaRepo = null,
  gateway = null,
  logger,
  startedAt = Date.now(),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Log de acesso enxuto: método, rota e status (sem querystrings nem headers).
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      logger.info('http', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - start,
      });
    });
    next();
  });

  const chatJid = config.whatsapp.groupJid;
  const apiAuth = createApiAuth({ config, apiKeysRepo, logger });
  const executeTool = createToolExecutor({
    inbox,
    offers,
    events,
    eventsService,
    chatMap,
    gateway,
    logger,
    publicUrl: config.mcp.publicUrl,
    chatJid,
  });
  const mcp = createMcpRouter({ executeTool, events, publicUrl: config.mcp.publicUrl, logger });

  app.use('/health', createHealthRouter({ startedAt }));
  app.use('/webhook', createWebhookRouter({ config, gateway, logger }));
  app.use('/admin', createAdminRouter({ config, inbox, offers, events, apiKeysRepo, gateway, logger, startedAt }));
  app.use('/pair', createPairPageRouter({ config, gateway }));
  app.use('/media', createMediaRouter({ mediaRepo, config }));
  app.use('/apikey', createApikeyPageRouter({ config }));

  if (config.mcp.enabled) {
    app.use('/api', apiAuth.middleware, createApiRouter({
      chatJid,
      inbox,
      offers,
      events,
      eventsService,
      chatMap,
      gateway,
      logger,
    }));

    // Interface de recepção: HTML que conecta no /mcp usando a chave do navegador.
    app.get('/mcp/ui', (req, res) => {
      res.type('html').send(renderUiPage({ mcpUrl: `${config.mcp.publicUrl || ''}/mcp` }));
    });

    app.use('/mcp', (req, res, next) => {
      // Streams SSE (GET) não passam por aqui sem Bearer: aceitam ?key= na URL
      // para navegadores que abrem o EventSource (Authorization não é suportado).
      if (req.method === 'GET' && typeof req.query.key === 'string' && req.query.key && !req.get('authorization')) {
        req.headers.authorization = `Bearer ${req.query.key}`;
      }
      apiAuth.middleware(req, res, () => mcp.router(req, res, next));
    });
  }

  app.get('/', (req, res) => {
    res.json({ service: 'oportunidadeflip', ok: true });
  });

  app.use((req, res) => {
    res.status(404).json({ ok: false, error: 'not_found' });
  });

  // Handler de erro (inclui JSON malformado -> 400).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, error: 'json_invalido' });
      return;
    }
    logger.error('erro não tratado na rota', { error: err, path: req.path });
    res.status(500).json({ ok: false, error: 'internal_error' });
  });

  app.closeStreams = mcp.closeAllStreams;
  return app;
}
