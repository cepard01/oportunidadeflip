import pg from 'pg';

const { Pool } = pg;

/**
 * Conexão com o Postgres do Supabase (ou qualquer Postgres compatível).
 *
 * Usada para duas coisas quando o Render Free não tem disco persistente:
 *  1. guardar a sessão do Baileys (credenciais + chaves) com escrita direta;
 *  2. guardar um snapshot do SQLite da aplicação (restaurado no boot).
 *
 * Variáveis de ambiente:
 *   SUPABASE_DB_URL (ou DATABASE_URL)  postgres://... (use a URL do pooler do Supabase)
 *   SUPABASE_DB_SSL                    "false" desliga o SSL (padrão: ligado fora de localhost)
 */
export function createSupabasePool({ connectionString, ssl, logger } = {}) {
  if (!connectionString) throw new Error('connectionString é obrigatório para o pool do Supabase');

  let sslOption = ssl;
  if (sslOption === undefined) {
    const isLocal = /(^|@)(localhost|127\.0\.0\.1)[:/]/.test(connectionString);
    const hasSslMode = /[?&]sslmode=/.test(connectionString);
    sslOption = isLocal || hasSslMode ? undefined : { rejectUnauthorized: false };
  }

  const pool = new Pool({
    connectionString,
    ssl: sslOption,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  // Sem este listener, um erro de conexão ociosa derrubaria o processo.
  pool.on('error', (err) => {
    logger?.warn?.('erro na conexão ociosa com o Supabase', { error: err?.message ?? err });
  });

  return pool;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS wa_auth_creds (
     id TEXT PRIMARY KEY,
     value TEXT NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS wa_auth_keys (
     type TEXT NOT NULL,
     id TEXT NOT NULL,
     value TEXT NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (type, id)
   )`,
  `CREATE TABLE IF NOT EXISTS app_state (
     key TEXT PRIMARY KEY,
     data BYTEA NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
];

/**
 * Cria as tabelas usadas pela persistência (idempotente).
 */
export async function ensureSupabaseSchema(pool) {
  for (const sql of SCHEMA) {
    await pool.query(sql);
  }
}
