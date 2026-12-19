import crypto from 'node:crypto';

function parseImagens(raw) {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}

function toOffer(row) {
  if (!row) return null;
  return {
    id: row.id,
    titulo: row.titulo,
    preco: row.preco ?? null,
    link: row.link ?? null,
    fonte: row.fonte,
    local: row.local ?? null,
    descricao: row.descricao ?? null,
    imagens: parseImagens(row.imagens),
    criado_em: row.criado_em,
    status: row.status,
    erro: row.erro ?? null,
    enviado_em: row.enviado_em ?? null,
  };
}

/**
 * Histórico de ofertas enviadas pelo Muse ao grupo.
 */
export function createOffersRepo(db, { now = () => new Date(), generateId = () => crypto.randomUUID() } = {}) {
  const stmts = {
    insert: db.prepare(`
      INSERT INTO offers (id, titulo, preco, link, fonte, local, descricao, imagens, criado_em, status, erro, enviado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateSent: db.prepare(`
      UPDATE offers SET status = ?, erro = ?, enviado_em = ? WHERE id = ?
    `),
    getById: db.prepare('SELECT * FROM offers WHERE id = ?'),
    getByLink: db.prepare('SELECT * FROM offers WHERE link = ? ORDER BY criado_em DESC LIMIT 1'),
    list: db.prepare('SELECT * FROM offers ORDER BY criado_em DESC, rowid DESC LIMIT ?'),
    counts: db.prepare('SELECT status, COUNT(*) AS total FROM offers GROUP BY status'),
  };
  const iso = () => now().toISOString();

  return {
    create({ titulo, preco = null, link = null, fonte, local = null, descricao = null, imagens = null, status = 'enviado', erro = null, enviadoEm = null }) {
      const id = generateId();
      const criadoEm = iso();
      stmts.insert.run(
        id,
        String(titulo),
        preco == null ? null : String(preco),
        link == null ? null : String(link),
        String(fonte),
        local == null ? null : String(local),
        descricao == null ? null : String(descricao),
        Array.isArray(imagens) && imagens.length ? JSON.stringify(imagens) : null,
        criadoEm,
        status,
        erro,
        enviadoEm,
      );
      return toOffer(stmts.getById.get(id));
    },

    get(id) {
      return toOffer(stmts.getById.get(id));
    },

    getByLink(link) {
      return toOffer(stmts.getByLink.get(link));
    },

    list({ limit = 50 } = {}) {
      const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
      return stmts.list.all(safeLimit).map(toOffer);
    },

    markSent(id, enviadoEm = iso()) {
      stmts.updateSent.run('enviado', null, enviadoEm, id);
      return toOffer(stmts.getById.get(id));
    },

    markError(id, erro) {
      stmts.updateSent.run('erro', String(erro ?? ''), null, id);
      return toOffer(stmts.getById.get(id));
    },

    counts() {
      const result = { total: 0 };
      for (const row of stmts.counts.all()) {
        result[row.status] = row.total;
        result.total += row.total;
      }
      return result;
    },
  };
}
