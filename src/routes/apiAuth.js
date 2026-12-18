import { extractBearer, matchesAnyToken } from '../auth.js';

/**
 * Middleware de autenticação da API do Muse (REST e MCP).
 * Aceita:
 *  - uma chave de api_keys (criada via `npm run apikey create`, só o hash fica no banco);
 *  - MCP_API_KEY estático (opcional, via env);
 *  - MCP_API_KEY estático (opcional, via env).
 *
 * Sem nenhuma chave configurada, responde 503 (API desabilitada).
 */
export function createApiAuth({ config, apiKeysRepo, logger = null }) {
  const staticTokens = [config.mcp.staticKey].filter(Boolean);

  const middleware = (req, res, next) => {
    const hasAnyKey = staticTokens.length > 0 || apiKeysRepo.list().some((key) => !key.revoked_at);
    if (!hasAnyKey) {
      res.status(503).json({
        ok: false,
        error: 'api_disabled',
        message: 'Crie uma chave com `npm run apikey create` ou defina MCP_API_KEY',
      });
      return;
    }

    // Aceita a chave por header (padrão) ou por query (?key=), para clientes
    // que não conseguem enviar Authorization (ex.: alguns conectores MCP).
    let token = extractBearer(req);
    if (!token && typeof req.query?.key === 'string' && req.query.key) token = req.query.key;
    if (!token) {
      res.status(401).json({ ok: false, error: 'unauthorized', message: 'Informe Authorization: Bearer <chave>' });
      return;
    }

    if (matchesAnyToken(token, staticTokens)) {
      req.authKey = { id: 'static', name: 'env:MCP_API_KEY' };
      next();
      return;
    }

    const row = apiKeysRepo.findActive(token);
    if (row) {
      apiKeysRepo.touch(token);
      req.authKey = { id: row.id, name: row.name };
      next();
      return;
    }

    logger?.debug?.('requisição não autorizada', { path: req.path });
    res.status(401).json({ ok: false, error: 'unauthorized' });
  };

  return { middleware };
}
