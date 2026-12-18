import makeWASocket, {
  Browsers,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useSqliteAuthState,
} from 'baileys';
import pino from 'pino';
import { createAuthState } from './authState.js';
import { createPgAuthStore } from '../db/pgAuthStore.js';

/**
 * Fábrica padrão do socket Baileys. Em testes é substituída por um stub.
 *
 * Persistência da sessão:
 *  - com `supabasePool` (ou `authStore`), credenciais e chaves vão para o
 *    Postgres do Supabase (escrita direta) — a sessão sobrevive a deploys;
 *  - sem ele, usa o SQLite local em `authDbPath` (desenvolvimento/testes).
 *
 * @param {object} options
 * @param {string} [options.authDbPath]   caminho do SQLite de sessão (fallback local)
 * @param {object} [options.supabasePool] pool `pg` para persistir a sessão
 * @param {object} [options.authStore]    store de auth alternativo (testes)
 * @param {object} [options.logger]       logger pino-compatible; padrão: pino silencioso
 * @param {object} [options.socketOptions] opções extras para makeWASocket
 */
export async function createBaileysSocket({ authDbPath, supabasePool, authStore, logger, socketOptions = {} }) {
  const pinoLogger = logger ?? pino({ level: process.env.BAILEYS_LOG_LEVEL ?? 'silent' });

  let state;
  let saveCreds;
  let closeAuth = async () => {};

  if (authStore || supabasePool) {
    const store = authStore ?? createPgAuthStore(supabasePool);
    ({ state, saveCreds } = await createAuthState(store, { logger: pinoLogger }));
  } else {
    const sqlite = await useSqliteAuthState({ dbPath: authDbPath });
    state = sqlite.state;
    saveCreds = sqlite.saveCreds;
    closeAuth = sqlite.close;
  }

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    // Sem rede/versão: Baileys usa a versão embutida.
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, pinoLogger),
    },
    logger: pinoLogger,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    ...socketOptions,
  });

  return { sock, saveCreds, closeAuth, isRegistered: () => Boolean(state.creds?.registered) };
}
