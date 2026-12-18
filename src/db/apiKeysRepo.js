import crypto from 'node:crypto';
import { generateToken, hashToken } from '../auth.js';

/**
 * Chaves de API do Muse (tabela api_keys). Apenas o hash SHA-256 é persistido.
 */
export function createApiKeysRepo(db, { now = () => new Date() } = {}) {
  const stmts = {
    insert: db.prepare(`
      INSERT INTO api_keys (id, name, key_hash, created_at, last_used_at, revoked_at)
      VALUES (?, ?, ?, ?, NULL, NULL)
    `),
    find: db.prepare('SELECT * FROM api_keys WHERE key_hash = ?'),
    touch: db.prepare('UPDATE api_keys SET last_used_at = ? WHERE key_hash = ?'),
    revoke: db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?'),
    list: db.prepare('SELECT id, name, created_at, last_used_at, revoked_at FROM api_keys ORDER BY created_at ASC'),
  };
  const iso = () => now().toISOString();

  return {
    create(name = 'muse') {
      const token = generateToken('ofk');
      const id = `key_${crypto.randomBytes(6).toString('hex')}`;
      const createdAt = iso();
      stmts.insert.run(id, String(name), hashToken(token), createdAt);
      return {
        id,
        name: String(name),
        key: token,
        created_at: createdAt,
      };
    },

    /** Retorna a chave ativa (não revogada) correspondente ao token, ou null. */
    findActive(token) {
      if (!token) return null;
      const row = stmts.find.get(hashToken(token));
      if (!row || row.revoked_at) return null;
      return row;
    },

    touch(token) {
      try {
        stmts.touch.run(iso(), hashToken(token));
      } catch {
        // ignora falhas de telemetria
      }
    },

    revoke(id) {
      return stmts.revoke.run(iso(), id).changes === 1;
    },

    list() {
      return stmts.list.all().map((row) => ({ ...row }));
    },
  };
}
