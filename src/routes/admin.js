import { Router } from 'express';
import { extractBearer, matchesAnyToken } from '../auth.js';

/**
 * Rotas de administração/observabilidade do dono do sistema.
 * Autenticação: Bearer <ADMIN_TOKEN> (env). Sem ADMIN_TOKEN, respondem 503.
 * Aqui (e só aqui) aparecem detalhes internos: chats, remetentes, estado do canal.
 */
export function createAdminRouter({ config, inbox, offers, events, apiKeysRepo = null, gateway, logger, startedAt = Date.now() }) {
  const router = Router();
  const adminToken = config.auth.adminToken;

  router.use((req, res, next) => {
    if (!adminToken) {
      res.status(503).json({ ok: false, error: 'admin_disabled', message: 'Configure ADMIN_TOKEN para habilitar /admin' });
      return;
    }
    const token = extractBearer(req);
    if (!matchesAnyToken(token, adminToken)) {
      res.status(401).json({ ok: false, error: 'unauthorized' });
      return;
    }
    next();
  });

  router.get('/status', (req, res) => {
    res.status(200).json({
      ok: true,
      env: config.nodeEnv,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      whatsapp: gateway?.status ? gateway.status() : { state: 'not_configured' },
      inbox: inbox.counts(),
      offers: offers.counts(),
      events: { latest_seq: events.latestSeq(), pendentes_push: events.undeliveredCount() },
      config: {
        groupJid: config.whatsapp.groupJid,
        ownerJid: config.whatsapp.ownerJid,
        mention: config.whatsapp.mention,
        mcpEnabled: config.mcp.enabled,
        eventWebhook: Boolean(config.events.webhookUrl),
      },
    });
  });

  // Pareamento sem Shell (Render Free): pede o código de 8 dígitos.
  // POST /admin/pair  { "phone": "5521979880921" }
  router.post('/pair', async (req, res) => {
    try {
      const phone = req.body?.phone ?? config.whatsapp.pairPhone;
      if (!gateway?.requestPairingCode) {
        res.status(503).json({ ok: false, error: 'whatsapp_disabled' });
        return;
      }
      const result = await gateway.requestPairingCode(phone);
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      logger?.warn?.('falha ao pedir código de pareamento', { error: err?.message ?? err });
      res.status(400).json({ ok: false, error: 'pair_failed', message: err?.message ?? String(err) });
    }
  });

  router.get('/qr', (req, res) => {
    const qr = gateway?.status?.().qr ?? null;
    res.status(200).json({ ok: true, qr });
  });

  // Código de pareamento atual (se houver)
  router.get('/pairing-code', (req, res) => {
    res.status(200).json({ ok: true, code: gateway?.status?.().pairingCode ?? null, registered: gateway?.status?.().user ? true : false });
  });

  router.get('/pedidos', (req, res) => {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    res.status(200).json({ ok: true, items: inbox.listDetailed({ status, limit: req.query.limit }) });
  });

  router.get('/ofertas', (req, res) => {
    res.status(200).json({ ok: true, items: offers.list({ limit: req.query.limit }) });
  });

  // Geração de chave de API do Muse sem Shell (Render Free).
  router.post('/apikey', (req, res) => {
    const name = (req.body?.name ?? 'muse').toString().trim() || 'muse';
    try {
      const created = apiKeysRepo.create(name);
      res.status(200).json({ ok: true, id: created.id, name: created.name, key: created.key, created_at: created.created_at });
    } catch (err) {
      logger?.warn?.('falha ao criar chave de API', { error: err?.message ?? err });
      res.status(500).json({ ok: false, error: 'create_failed', message: err?.message ?? String(err) });
    }
  });

  router.get('/apikey', (req, res) => {
    const rows = apiKeysRepo.list();
    res.status(200).json({ ok: true, items: rows });
  });

  router.get('/eventos', (req, res) => {
    const after = Number.parseInt(req.query.after ?? '0', 10) || 0;
    res.status(200).json({ ok: true, latest_seq: events.latestSeq(), events: events.listAfter(after, { limit: req.query.limit }) });
  });

  logger?.debug?.('admin router criado');
  return router;
}
