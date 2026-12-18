import dns from 'node:dns';
import net from 'node:net';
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
 *
 * Dica: em redes sem IPv6 (Render Free) use a URL do pooler do Supabase
 * (Session pooler). O socket abaixo prefere IPv4 quando o host tem registro A,
 * mas o endpoint de conexão direta do Supabase costuma responder só em IPv6.
 */

/**
 * Socket TCP que prefere IPv4 quando o host tem os dois registros.
 * Em redes sem rota IPv6 (Render Free) conectar no AAAA dá ENETUNREACH;
 * em hosts só-IPv6 (conexão direta do Supabase) ainda usamos o AAAA.
 */
function createPreferIpv4Socket() {
  const socket = new net.Socket();
  const connect = socket.connect.bind(socket);
  socket.connect = (port, host, ...rest) => {
    if (typeof port === 'object' || !host || net.isIP(host)) return connect(port, host, ...rest);
    dns.lookup(host, { all: true }, (err, addresses) => {
      if (err) return socket.destroy(err);
      const chosen = addresses.find((entry) => entry.family === 4) ?? addresses[0];
      connect(port, chosen.address, ...rest);
    });
    return socket;
  };
  return socket;
}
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
    // `pg` chama esta fábrica e depois `stream.connect(porta, host)`.
    stream: () => createPreferIpv4Socket(),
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

/** Mostra só o host/porta da URL do banco (sem usuário/senha). */
export function describeDatabaseUrl(connectionString) {
  try {
    const url = new URL(connectionString);
    return `${url.hostname}:${url.port || 5432}`;
  } catch {
    return 'host desconhecido';
  }
}

/**
 * Dica de diagnóstico para falhas de conexão comuns.
 */
export function connectionHint(err) {
  if (err?.code === 'ENETUNREACH' || err?.code === 'EHOSTUNREACH') {
    return 'Conexão por IPv6 inalcançável na rede do Render Free. Você está usando a conexão DIRETA do Supabase (db.<ref>.supabase.co), que é IPv6-only. Troque a SUPABASE_DB_URL pela do POOLER COMPARTILHADO: Supabase > Database > Connection string > "Session pooler" (host aws-0-<regiao>.pooler.supabase.com, porta 5432). É grátis e aceita IPv4.';
  }
  if (err?.code === 'ENOTFOUND') {
    return 'Host do banco não encontrado: confira a SUPABASE_DB_URL.';
  }
  if (err?.code === '28P01' || /password authentication failed/i.test(err?.message ?? '')) {
    return 'Senha do banco recusada: confira a senha na SUPABASE_DB_URL.';
  }
  if (err?.code === 'ECONNREFUSED') {
    return 'Conexão recusada: confira host/porta e se o banco aceita conexões externas.';
  }
  return null;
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
