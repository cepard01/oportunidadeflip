import crypto from 'node:crypto';

const tableExists = (db, name) => Boolean(db.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name = ?').get('table', name));

/**
 * Mapa opaco chat_<hex> -> JID real.
 *
 * A API nunca aceita um JID/telefone vindo do Muse: ela aceita apenas um destes
 * ids opacos (gerados quando um pedido chega pelo grupo ou pelo privado), e o
 * servidor resolve o JID internamente. Ids desconhecidos -> 404.
 *
 * Persistido de forma preguiçosa na tabela kv (se existir).
 */
export function createChatMap(db, { salt = '', logger = null } = {}) {
  const byId = new Map();
  const byJid = new Map();
  const persisted = tableExists(db, 'kv');

  if (persisted) {
    try {
      for (const row of db.prepare('SELECT key, value FROM kv').all()) {
        if (!String(row.key).startsWith('chatmap:')) continue;
        const id = String(row.key).slice('chatmap:'.length);
        const jid = String(row.value);
        byId.set(id, jid);
        byJid.set(jid, id);
      }
    } catch (err) {
      logger?.warn?.('falha ao carregar mapa de chats', { error: err });
    }
  }

  function persist(id, jid) {
    if (!persisted) return;
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS kv (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
      db.prepare(`
        INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(`chatmap:${id}`, jid, new Date().toISOString());
    } catch (err) {
      logger?.warn?.('falha ao persistir chatmap', { error: err });
    }
  }

  function existingForJid(jid) {
    return byJid.get(jid) ?? null;
  }

  function deriveId(jid) {
    // Ids antigos (antes do chatmap) usam o mesmo algoritmo, para não quebrar links.
    const digest = crypto.createHash('sha256').update(`${salt}:${String(jid).trim().toLowerCase()}`).digest('hex');
    return `chat_${digest.slice(0, 16)}`;
  }

  return {
    /** Garante um chat_id opaco para o JID e o associa internamente. */
    ensure(jid) {
      if (!jid) return null;
      const existing = existingForJid(jid);
      if (existing) return existing;
      let id = deriveId(jid);
      if (byId.has(id) && byId.get(id) !== jid) {
        // Colisão improvável: usa sufixo aleatório.
        id = `${id}${crypto.randomBytes(2).toString('hex')}`;
      }
      byId.set(id, jid);
      byJid.set(jid, id);
      persist(id, jid);
      return id;
    },

    /** Resolve um chat_id opaco para o JID real, ou null. */
    resolve(chatId) {
      if (typeof chatId !== 'string') return null;
      return byId.get(chatId) ?? null;
    },
  };
}
