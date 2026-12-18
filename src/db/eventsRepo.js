import crypto from 'node:crypto';

function parsePayload(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function toPublicEvent(row) {
  return {
    seq: row.seq,
    type: row.type,
    created_at: row.created_at,
    data: parsePayload(row.payload),
  };
}

function toRecord(row) {
  return {
    id: row.id,
    seq: row.seq,
    type: row.type,
    payload: parsePayload(row.payload),
    created_at: row.created_at,
    delivered: row.delivered === 1,
    attempts: row.attempts,
    next_attempt_at: row.next_attempt_at,
    last_error: row.last_error ?? null,
    delivered_at: row.delivered_at ?? null,
  };
}

/**
 * Fila persistente de eventos para o Muse.
 *
 * Tipos:
 *  - "sistema": mensagens do sistema (ex.: oferta enviada ao grupo, pedido respondido).
 *  - "pedido":  pedido de oferta personalizada feito no grupo ou no privado.
 *
 * O Muse lê por índice incremental (`after=<seq>`) via MCP (tools) ou REST.
 * Eventos criados pelo próprio Muse ("sistema" de oferta) já nascem entregues.
 */
export function createEventsRepo(db, { now = () => new Date(), generateId = () => crypto.randomUUID() } = {}) {
  const stmts = {
    insert: db.prepare(`
      INSERT INTO events (id, seq, type, payload, created_at, delivered, attempts, next_attempt_at, last_error, delivered_at)
      VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM events), ?, ?, ?, ?, 0, ?, ?, ?)
    `),
    insertDelivered: db.prepare(`
      INSERT INTO events (id, seq, type, payload, created_at, delivered, attempts, next_attempt_at, last_error, delivered_at)
      VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM events), ?, ?, ?, 1, 0, ?, NULL, ?)
    `),
    byId: db.prepare('SELECT * FROM events WHERE id = ?'),
    after: db.prepare('SELECT * FROM events WHERE seq > ? AND (? IS NULL OR type = ?) ORDER BY seq ASC LIMIT ?'),
    latest: db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT ?'),
    pending: db.prepare(`
      SELECT * FROM events WHERE delivered = 0 AND next_attempt_at <= ? ORDER BY seq ASC LIMIT ?
    `),
    markDelivered: db.prepare(`
      UPDATE events SET delivered = 1, delivered_at = ?, attempts = attempts + 1, last_error = NULL
      WHERE id = ? AND delivered = 0
    `),
    markAttempt: db.prepare(`
      UPDATE events SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? WHERE id = ? AND delivered = 0
    `),
    lastSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM events'),
    undeliveredCount: db.prepare('SELECT COUNT(*) AS total FROM events WHERE delivered = 0'),
  };
  const iso = () => now().toISOString();

  return {
    /**
     * Registra um evento para o Muse.
     * @param {object} input
     * @param {string} input.type
     * @param {object} input.data campos extras (ex.: pedido: {id, texto, origem}; sistema: {tipo, oferta|resposta})
     * @param {boolean} [input.fromMuse] true se o evento foi criado pelo próprio Muse (já entregue)
     */
    add({ type, data = {}, fromMuse = false }) {
      const id = generateId();
      const createdAt = iso();
      const payload = JSON.stringify({ type, ...data });
      if (fromMuse) {
        stmts.insertDelivered.run(id, type, payload, createdAt, createdAt, createdAt);
      } else {
        stmts.insert.run(id, type, payload, createdAt, createdAt, 0, createdAt);
      }
      return toRecord(stmts.byId.get(id));
    },

    get(id) {
      const row = stmts.byId.get(id);
      return row ? toRecord(row) : null;
    },

    /**
     * Eventos com seq > after (crescente). Se `types` for informado, filtra por tipo.
     */
    listAfter(after = 0, { types = null, limit = 50 } = {}) {
      const safeAfter = Number.isFinite(Number(after)) ? Number(after) : 0;
      const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
      return stmts.after.all(safeAfter, types, types, safeLimit).map(toPublicEvent);
    },

    latest(limit = 10) {
      return stmts.latest.all(Math.min(Math.max(Number.parseInt(limit, 10) || 10, 1), 200)).map(toPublicEvent);
    },

    /** Cursor atual (último seq). Use ao conectar para não reprocessar eventos antigos. */
    latestSeq() {
      return stmts.lastSeq.get().seq;
    },

    pending(limit = 20) {
      return stmts.pending.all(iso(), limit).map(toRecord);
    },

    markDelivered(id) {
      stmts.markDelivered.run(iso(), id);
    },

    markAttempt(id, { retryAt, error }) {
      stmts.markAttempt.run(retryAt, error, id);
    },

    undeliveredCount() {
      return stmts.undeliveredCount.get().total;
    },
  };
}
