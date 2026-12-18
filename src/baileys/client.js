import makeWASocket, {
  Browsers,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useSqliteAuthState,
} from 'baileys';
import pino from 'pino';

/**
 * Fábrica padrão do socket Baileys. Em testes é substituída por um stub.
 *
 * @param {object} options
 * @param {string} options.authDbPath  caminho do SQLite de sessão (auth state)
 * @param {object} [options.logger]    logger pino-compatible; padrão: pino silencioso
 * @param {object} [options.socketOptions] opções extras para makeWASocket
 */
export async function createBaileysSocket({ authDbPath, logger, socketOptions = {} }) {
  const pinoLogger = logger ?? pino({ level: process.env.BAILEYS_LOG_LEVEL ?? 'silent' });

  const { state, saveCreds, close: closeAuth } = await useSqliteAuthState({ dbPath: authDbPath });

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

  return { sock, saveCreds, closeAuth };
}
