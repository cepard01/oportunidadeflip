import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA_VERSION = 3;

// v2: `inbox` (pedidos), `offers` (ofertas enviadas pelo Muse) e `api_keys`.
// O chat de destino nunca é exposto pela API pública: quem recebe é decidido aqui.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY,
  texto TEXT NOT NULL,
  origem TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo', 'processando', 'respondido', 'erro')),
  resposta TEXT,
  respondido_em TEXT,
  erro TEXT,
  chat_jid TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  remetente TEXT,
  remetente_id TEXT,
  ack_enviado_em TEXT,
  media_id TEXT,
  UNIQUE (chat_jid, source_message_id)
);

CREATE INDEX IF NOT EXISTS inbox_status_criado_idx ON inbox (status, criado_em);

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  preco TEXT,
  link TEXT,
  fonte TEXT NOT NULL,
  local TEXT,
  descricao TEXT,
  imagens TEXT,
  criado_em TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado', 'erro')),
  erro TEXT,
  enviado_em TEXT
);

CREATE INDEX IF NOT EXISTS offers_criado_idx ON offers (criado_em);
CREATE INDEX IF NOT EXISTS offers_link_idx ON offers (link);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  filename TEXT,
  data BLOB NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS media_created_idx ON media (created_at);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Eventos para o Muse: "sistema" (ofertas enviadas, pedidos respondidos) e "pedido".
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT,
  delivered_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS events_seq_idx ON events (seq);
CREATE INDEX IF NOT EXISTS events_pending_idx ON events (delivered, next_attempt_at, seq);
`;

/**
 * Abre o banco SQLite (nativo do Node >= 24), aplica o schema e migra o
 * que for necessário. Use ':memory:' para testes.
 */
export function openDatabase(databasePath) {
  if (!databasePath) throw new Error('databasePath é obrigatório');

  if (databasePath !== ':memory:') {
    const resolved = path.resolve(databasePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }

  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current === 1) {
    // v1 usava outro rótulo de origem para o grupo.
    db.exec("UPDATE inbox SET origem = 'grupo' WHERE origem = 'whatsapp:grupo'");
  }
  db.exec(SCHEMA);
  // Migração para bancos antigos: garante coluna media_id.
  try {
    const cols = db.prepare('PRAGMA table_info(inbox)').all().map((c) => c.name);
    if (!cols.includes('media_id')) {
      db.exec('ALTER TABLE inbox ADD COLUMN media_id TEXT');
    }
  } catch { /* ignora */ }
  // Migração: garante coluna imagens em offers.
  try {
    const cols = db.prepare('PRAGMA table_info(offers)').all().map((c) => c.name);
    if (!cols.includes('imagens')) {
      db.exec('ALTER TABLE offers ADD COLUMN imagens TEXT');
    }
  } catch { /* ignora */ }
  if (current < SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
  return db;
}
