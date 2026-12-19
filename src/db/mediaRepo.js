import crypto from 'node:crypto';

/**
 * Armazena mídias recebidas (imagens, vídeos, etc.) para que o Muse possa
 * consultá-las (via URL autenticada) e responder com contexto visual.
 */
export function createMediaRepo(db, { now = () => new Date(), generateId = () => crypto.randomUUID() } = {}) {
  const stmts = {
    insert: db.prepare(`
      INSERT INTO media (id, mime, filename, data, size, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    getById: db.prepare('SELECT id, mime, filename, size, created_at, data FROM media WHERE id = ?'),
  };
  const iso = () => now().toISOString();

  return {
    create({ mime, filename = null, data }) {
      const id = generateId();
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      stmts.insert.run(id, String(mime || 'application/octet-stream'), filename ? String(filename) : null, buf, buf.length, iso());
      return id;
    },
    get(id) {
      const row = stmts.getById.get(id);
      if (!row) return null;
      return {
        id: row.id,
        mime: row.mime,
        filename: row.filename,
        size: row.size,
        created_at: row.created_at,
        data: row.data,
      };
    },
  };
}