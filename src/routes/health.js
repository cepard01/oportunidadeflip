import { Router } from 'express';

/**
 * GET /health — verificação pública de disponibilidade (Render health check).
 * Não expõe detalhes de infraestrutura.
 */
export function createHealthRouter({ startedAt = Date.now() }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.status(200).json({
      ok: true,
      service: 'oportunidadeflip',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  return router;
}
