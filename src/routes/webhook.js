import crypto from 'node:crypto';
import { Router } from 'express';

function timingSafeEquals(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function extractToken(req) {
  const header = req.get('authorization');
  if (header && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const alt = req.get('x-webhook-token');
  return alt ? String(alt).trim() : '';
}

/**
 * POST /webhook/cepo
 * Compatibilidade com o contrato do webhook "cepo" (Make): corpo { "mensagem": "..." }.
 * Reimplementado sem Make: recebe a mensagem e envia ao grupo configurado via Baileys.
 *
 * Se `WEBHOOK_TOKEN` estiver definido, exige Authorization: Bearer <token>
 * (ou x-webhook-token). Em produção, sem token o webhook fica desabilitado.
 */
export function createWebhookRouter({ config, gateway, logger }) {
  const router = Router();

  router.post('/cepo', async (req, res) => {
    const expected = config.auth.webhookToken;
    if (!expected) {
      if (config.isProduction) {
        res.status(503).json({
          ok: false,
          error: 'webhook_disabled',
          message: 'Configure WEBHOOK_TOKEN para habilitar o webhook em produção',
        });
        return;
      }
    } else {
      const provided = extractToken(req);
      if (!provided || !timingSafeEquals(provided, expected)) {
        res.status(401).json({ ok: false, error: 'unauthorized' });
        return;
      }
    }

    const body = req.body;
    const mensagem = body && typeof body.mensagem === 'string' ? body.mensagem.trim() : '';
    if (!mensagem) {
      res.status(400).json({ ok: false, error: 'mensagem_obrigatoria', message: 'Campo "mensagem" é obrigatório' });
      return;
    }

    if (!gateway) {
      res.status(503).json({
        ok: false,
        error: 'whatsapp_not_configured',
        message: 'WhatsApp (Baileys) não configurado',
      });
      return;
    }

    try {
      const result = await gateway.sendText(config.whatsapp.groupJid, mensagem);
      logger.info('mensagem enviada via webhook cepo', { length: mensagem.length });
      res.status(200).json({ ok: true, group: config.whatsapp.groupJid, result });
    } catch (err) {
      logger.error('falha ao enviar mensagem via webhook cepo', { error: err });
      res.status(502).json({
        ok: false,
        error: 'send_failed',
        message: err?.message ?? 'Falha ao enviar mensagem',
      });
    }
  });

  return router;
}
