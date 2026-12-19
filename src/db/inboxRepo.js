import crypto from 'node:crypto';

export const STATUS = Object.freeze({
  NOVO: 'novo',
  PROCESSANDO: 'processando',
  RESPONDIDO: 'respondido',
  ERRO: 'erro',
});

// Campos seguros para a API pública (nunca expõe chat_jid, remetente ou ids internos).
function toItem(row) {
  if (!row) return null;
  return {
    id: row.id,
    texto: row.texto,
    origem: row.origem,
    criado_em: row.criado_em,
    status: row.status,
    resposta: row.resposta ?? '',
    respondido_em: row.respondido_em ?? null,
    media_id: row.media_id ?? null,
    erro: row.erro ?? null,
  };
}

function toAdminItem(row) {
  if (!row) return null;
  return {
    ...toItem(row),
    chat: row.chat_jid,
    chat_jid: row.chat_jid,
    media_id: row.media_id ?? null,
    source_message_id: row.source_message_id,
    remetente: row.remetente ?? null,
    remetente_id: row.remetente_id ?? null,
    ack_enviado_em: row.ack_enviado_em ?? null,
  };
}

/**
 * Repositório dos pedidos (fila/inbox) que o Muse consulta.
 * Contrato de dados compatível com o planejado no Make Data Store "painel_inbox":
 * id, texto, origem, criado_em, status, resposta.
 */
export function createInboxRepo(db, { now = () => new Date(), generateId = () => crypto.randomUUID() } = {}) {
  const stmts = {
    insert: db.prepare(`
      INSERT INTO inbox (id, texto, origem, criado_em, status, resposta, chat_jid, source_message_id, remetente, remetente_id, media_id)
      VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)
      ON CONFLICT(chat_jid, source_message_id) DO NOTHING
    `),
    getById: db.prepare('SELECT * FROM inbox WHERE id = ?'),
    getBySource: db.prepare('SELECT * FROM inbox WHERE chat_jid = ? AND source_message_id = ?'),
    list: db.prepare(`SELECT * FROM inbox WHERE (? IS NULL OR status = ?) ORDER BY criado_em ASC, rowid ASC LIMIT ?`),
    claim: db.prepare(`
      UPDATE inbox SET status = ?, ack_enviado_em = COALESCE(ack_enviado_em, ?)
      WHERE id = ? AND status = ?
    `),
    markAck: db.prepare('UPDATE inbox SET ack_enviado_em = ? WHERE id = ?'),
    complete: db.prepare(`
      UPDATE inbox SET status = ?, resposta = ?, respondido_em = ?, erro = NULL
      WHERE id = ?
    `),
    fail: db.prepare(`
      UPDATE inbox SET status = ?, erro = ?
      WHERE id = ?
    `),
    reset: db.prepare(`UPDATE inbox SET status = ?, erro = NULL WHERE status = ?`),
    counts: db.prepare('SELECT status, COUNT(*) AS total FROM inbox GROUP BY status'),
  };

  const iso = () => now().toISOString();

  return {
    status: STATUS,

    /**
     * Insere um pedido. Idempotente por (chat_jid, source_message_id):
     * se já existir, retorna created:false e o item existente.
     */
    enqueue({ texto, origem, chatJid, sourceMessageId, remetente = null, remetenteId = null, mediaId = null }) {
      if (!texto || !String(texto).trim()) throw new Error('texto é obrigatório');
      if (!origem) throw new Error('origem é obrigatório');
      if (!chatJid) throw new Error('chatJid é obrigatório');
      if (!sourceMessageId) throw new Error('sourceMessageId é obrigatório');

      const normalized = {
        id: generateId(),
        texto: String(texto).trim(),
        origem,
        criado_em: iso(),
        status: STATUS.NOVO,
        chat_jid: chatJid,
        source_message_id: sourceMessageId,
        remetente,
        remetente_id: remetenteId,
        media_id: mediaId,
      };

      const result = stmts.insert.run(
        normalized.id,
        normalized.texto,
        normalized.origem,
        normalized.criado_em,
        normalized.status,
        normalized.chat_jid,
        normalized.source_message_id,
        normalized.remetente,
        normalized.remetente_id,
        normalized.media_id,
      );

      if (result.changes === 0) {
        return { created: false, item: toItem(stmts.getBySource.get(chatJid, sourceMessageId)) };
      }
      return { created: true, item: toItem(stmts.getById.get(normalized.id)) };
    },

    /** Versão pública (sem dados do chat). */
    get(id) {
      return toItem(stmts.getById.get(id));
    },

    /** Versão interna/admin (inclui chat, remetente e ids). */
    getDetailed(id) {
      return toAdminItem(stmts.getById.get(id));
    },

    getBySource(chatJid, sourceMessageId) {
      return toAdminItem(stmts.getBySource.get(chatJid, sourceMessageId));
    },

    /** Lista pública (sem dados do chat). */
    list({ status = null, limit = 50 } = {}) {
      const normalizedStatus = status || null;
      const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
      return stmts.list.all(normalizedStatus, normalizedStatus, safeLimit).map(toItem);
    },

    /** Lista interna/admin (com chat, remetente e ids). */
    listDetailed({ status = null, limit = 50 } = {}) {
      const normalizedStatus = status || null;
      const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
      return stmts.list.all(normalizedStatus, normalizedStatus, safeLimit).map(toAdminItem);
    },

    /**
     * Marca um item "novo" como "processando" (claim). Retorna false se não estava novo.
     */
    claim(id) {
      const result = stmts.claim.run(STATUS.PROCESSANDO, iso(), id, STATUS.NOVO);
      return result.changes === 1;
    },

    markAck(id) {
      stmts.markAck.run(iso(), id);
    },

    complete(id, resposta) {
      stmts.complete.run(STATUS.RESPONDIDO, String(resposta ?? ''), iso(), id);
      return toItem(stmts.getById.get(id));
    },

    fail(id, erro, { requeue = false } = {}) {
      if (requeue) {
        stmts.fail.run(STATUS.NOVO, String(erro ?? ''), id);
      } else {
        stmts.fail.run(STATUS.ERRO, String(erro ?? ''), id);
      }
      return toItem(stmts.getById.get(id));
    },

    /**
     * Devolve ao estado "novo" itens que ficaram presos em "processando" (ex.: restart).
     */
    requeueProcessing() {
      return stmts.reset.run(STATUS.NOVO, STATUS.PROCESSANDO).changes;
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
