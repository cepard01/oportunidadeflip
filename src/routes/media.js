import express from 'express';

export function createMediaRouter({ mediaRepo, config }) {
  const router = express.Router();
  const adminToken = config.auth.adminToken;
  const staticKey = config.mcp.staticKey;

  function authorized(req) {
    if (req.get('x-admin-token') === adminToken && adminToken) return true;
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (bearer && (bearer === staticKey || bearer === adminToken)) return true;
    if (typeof req.query?.key === 'string' && req.query.key && (req.query.key === staticKey || req.query.key === adminToken)) return true;
    // If no auth configured at all, allow (dev).
    if (!adminToken && !staticKey) return true;
    return false;
  }

  router.get('/:id', (req, res) => {
    if (!authorized(req)) {
      res.status(401).json({ ok: false, error: 'unauthorized' });
      return;
    }
    const item = mediaRepo?.get?.(req.params.id);
    if (!item) {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    res.set('Content-Type', item.mime);
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(item.data);
  });

  return router;
}