import { Router } from 'express';
import { OfferValidationError, formatOffer, formatPedidoResponse, validateOffer } from '../domain/offers.js';

function parseEventsLimit(value, fallback = 50) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, 1), 200);
}

function parseTypes(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const list = value.split(',').map((t) => t.trim()).filter(Boolean);
  return list.length > 0 ? list : null;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

function validateOfferList(raw) {
  const list = asArray(raw);
  if (list.length > 20) {
    throw new OfferValidationError('no máximo 20 ofertas por resposta');
  }
  return list.map(validateOffer);
}

/**
 * API REST do Muse (a mesma autenticação das ferramentas MCP).
 * A API nunca expõe chats/telefones: ofertas vão para o grupo, respostas vão
 * para o chat de origem do pedido. Nenhuma rota aceita destino do cliente.
 */
export function createApiRouter({ chatJid, inbox, offers, events, eventsService, chatMap, gateway, logger }) {
  const router = Router();

  // ---------- pedidos ----------
  router.get('/pedidos', (req, res) => {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    const allowed = new Set(['novo', 'processando', 'respondido', 'erro']);
    if (status && !allowed.has(status)) {
      res.status(400).json({ ok: false, error: 'status_invalido', allowed: [...allowed] });
      return;
    }
    const items = inbox.list({ status, limit: req.query.limit });
    res.status(200).json({ ok: true, count: items.length, items, counts: inbox.counts() });
  });

  router.get('/pedidos/next', (req, res) => {
    const item = inbox.list({ status: 'novo', limit: 1 })[0] ?? null;
    res.status(200).json({ ok: true, item });
  });

  router.get('/pedidos/:id', (req, res) => {
    const item = inbox.get(req.params.id);
    if (!item) {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    res.status(200).json({ ok: true, item });
  });

  router.post('/pedidos/:id/claim', (req, res) => {
    const item = inbox.get(req.params.id);
    if (!item) {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    if (item.status !== 'novo' || !inbox.claim(item.id)) {
      const current = inbox.get(item.id);
      res.status(409).json({ ok: false, error: 'conflict', message: `Item está com status "${current.status}"`, item: current });
      return;
    }
    res.status(200).json({ ok: true, item: inbox.get(item.id) });
  });

  router.post('/pedidos/:id/responder', async (req, res) => {
    const detailed = inbox.getDetailed(req.params.id);
    if (!detailed) {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    const item = inbox.get(detailed.id);
    if (item.status === 'respondido') {
      res.status(409).json({ ok: false, error: 'conflict', message: 'Pedido já respondido', item });
      return;
    }

    let validatedOffers;
    try {
      validatedOffers = validateOfferList(req.body?.ofertas ?? req.body?.offers);
    } catch (err) {
      if (err instanceof OfferValidationError) {
        res.status(400).json({ ok: false, error: 'oferta_invalida', message: err.message });
        return;
      }
      throw err;
    }
    const resposta = typeof req.body?.resposta === 'string' ? req.body.resposta.trim() : '';
    if (!resposta && validatedOffers.length === 0) {
      res.status(400).json({ ok: false, error: 'resposta_obrigatoria', message: 'Informe "resposta" ou ao menos uma oferta em "ofertas"' });
      return;
    }

    const texto = formatPedidoResponse(resposta, validatedOffers);
    const dest = detailed.chat_jid ?? detailed.chat;

    try {
      if (!gateway) throw new Error('Canal de envio não configurado');
      await gateway.sendText(dest, texto);
    } catch (err) {
      logger.error('falha ao enviar resposta do pedido', { pedidoId: item.id, error: err });
      const saved = inbox.complete(item.id, texto);
      eventsService.emitFalhaEnvio({ kind: 'pedido', id: item.id, erro: err?.message ?? 'falha de envio' });
      res.status(502).json({
        ok: false,
        error: 'send_failed',
        message: err?.message ?? 'Falha ao enviar a resposta',
        item: saved,
      });
      return;
    }

    const updated = inbox.complete(item.id, texto);
    eventsService.emitPedidoRespondido({ item: updated, ofertas: validatedOffers });
    logger.info('pedido respondido', { pedidoId: item.id, ofertas: validatedOffers.length });
    res.status(200).json({ ok: true, item: updated });
  });

  router.post('/pedidos/:id/falhar', (req, res) => {
    const item = inbox.get(req.params.id);
    if (!item) {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    const erro = typeof req.body?.erro === 'string' && req.body.erro.trim() ? req.body.erro.trim() : 'Erro informado pelo Muse';
    const requeue = req.body?.requeue === true;
    const updated = inbox.fail(item.id, erro, { requeue });
    logger.warn('pedido marcado como erro', { pedidoId: item.id, requeue });
    res.status(200).json({ ok: true, item: updated });
  });

  // ---------- ofertas ----------
  router.post('/ofertas', async (req, res) => {
    let offer;
    try {
      offer = validateOffer(req.body ?? {});
    } catch (err) {
      if (err instanceof OfferValidationError) {
        res.status(400).json({ ok: false, error: 'oferta_invalida', message: err.message });
        return;
      }
      throw err;
    }

    if (!gateway) {
      res.status(503).json({ ok: false, error: 'canal_indisponivel', message: 'Canal de envio não configurado' });
      return;
    }

    const texto = formatOffer(offer);
    try {
      await gateway.sendText(chatJid, texto);
    } catch (err) {
      logger.error('falha ao enviar oferta', { error: err });
      const saved = offers.create({ ...offer, status: 'erro', erro: err?.message ?? 'falha de envio' });
      eventsService.emitFalhaEnvio({ kind: 'oferta', id: saved.id, erro: err?.message ?? 'falha de envio' });
      res.status(502).json({ ok: false, error: 'send_failed', message: err?.message ?? 'Falha ao enviar a oferta', id: saved.id });
      return;
    }

    const saved = offers.create({ ...offer, status: 'enviado', enviadoEm: new Date().toISOString() });
    eventsService.emitOfertaEnviada({ offer: saved });
    logger.info('oferta enviada', { offerId: saved.id, fonte: saved.fonte });
    res.status(200).json({ ok: true, id: saved.id, oferta: saved });
  });

  router.get('/ofertas', (req, res) => {
    const items = offers.list({ limit: req.query.limit });
    res.status(200).json({ ok: true, count: items.length, items, counts: offers.counts() });
  });

  // ---------- eventos (mensagens do sistema e pedidos) ----------
  router.get('/events', (req, res) => {
    const hasAfter = req.query.after !== undefined && req.query.after !== '';
    const after = hasAfter ? Number.parseInt(req.query.after, 10) : 0;
    if (!Number.isFinite(after) || after < 0) {
      res.status(400).json({ ok: false, error: 'after_invalido' });
      return;
    }
    const types = parseTypes(req.query.types ?? req.query.type);
    const limit = parseEventsLimit(req.query.limit);
    const waitMs = Math.min(Math.max(Number.parseInt(req.query.wait, 10) || 0, 0), 25) * 1000;

    const respond = () => {
      const items = events.listAfter(after, { types, limit });
      res.status(200).json({
        ok: true,
        after,
        count: items.length,
        latest_seq: events.latestSeq(),
        events: items,
      });
    };

    if (waitMs === 0) {
      respond();
      return;
    }

    // Long-poll incremental: espera chegar pelo menos um evento (ou timeout) e devolve a lista real.
    const started = Date.now();
    const intervalMs = 500;
    const check = () => {
      if (events.listAfter(after, { types, limit: 1 }).length > 0 || Date.now() - started >= waitMs) {
        respond();
        return;
      }
      setTimeout(check, Math.min(intervalMs, Math.max(waitMs - (Date.now() - started), 10)));
    };
    check();
  });

  router.get('/events/latest', (req, res) => {
    res.status(200).json({ ok: true, latest_seq: events.latestSeq(), events: events.latest(parseEventsLimit(req.query.limit, 10)) });
  });

  return router;
}
