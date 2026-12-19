/**
 * Carrega e normaliza toda a configuração a partir de variáveis de ambiente.
 * Nenhum segredo tem valor padrão embutido no código.
 */

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

const DEFAULTS = {
  NODE_ENV: 'development',
  PORT: '3000',
  HOST: '0.0.0.0',
  LOG_LEVEL: 'info',
  DATABASE_PATH: './data/oportunidadeflip.db',
  WHATSAPP_AUTH_PATH: './data/baileys-auth.db',
  WHATSAPP_GROUP_JID: '120363415959856970@g.us',
  BOT_MENTION: '@zip',
  BOT_ACK_TEXT: 'buscando',
  WHATSAPP_ENABLED: 'true',
  OWNER_NUMBER: '5521990942808',
  WHATSAPP_PAIR_PHONE: '',
  MCP_ENABLED: 'true',
  MCP_API_KEY: '',
  MCP_PUBLIC_URL: '',
  META_AI_TOKEN: '',
  META_AI_MODEL: 'llama-3.3-70b-instruct',
  META_AI_VISION_MODEL: 'llama-4-scout-17b-16e-instruct',
  META_AI_BASE_URL: 'https://api.llama.com/v1',
  EVENT_WEBHOOK_URL: '',
  EVENT_WEBHOOK_TOKEN: '',
  EVENT_MAX_ATTEMPTS: '8',
  EVENT_TIMEOUT_MS: '8000',
  SUPABASE_DB_URL: '',
  DB_SNAPSHOT_INTERVAL_MS: '30000',
};

const LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error', 'silent']);

function str(env, key, fallback = '', { trim = true } = {}) {
  const value = env[key];
  if (value === undefined) return fallback;
  return trim ? String(value).trim() : String(value);
}

function bool(env, key, fallback = false) {
  const value = env[key];
  if (value === undefined || String(value).trim() === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'sim', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'nao', 'não', 'off'].includes(normalized)) return false;
  throw new ConfigError(`Variável ${key} inválida para booleano: "${value}"`);
}

function int(env, key, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const value = env[key];
  if (value === undefined || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new ConfigError(`Variável ${key} inválida: "${value}" (esperado inteiro entre ${min} e ${max})`);
  }
  return parsed;
}

function digitsOnly(value) {
  return String(value ?? '').replace(/\D+/g, '');
}

/**
 * Aceita "5521990942808" ou "5521990942808@s.whatsapp.net" e devolve o JID PN.
 */
export function normalizeOwnerJid(value) {
  if (!value) return null;
  const local = String(value).trim();
  if (local.includes('@')) {
    return /^[^@\s]+@s\.whatsapp\.net$/i.test(local) ? local : null;
  }
  const digits = digitsOnly(local);
  if (digits.length < 10 || digits.length > 15) return null;
  return `${digits}@s.whatsapp.net`;
}

/**
 * @param {Record<string, string | undefined>} env
 */
export function loadConfig(env = process.env) {
  const nodeEnv = str(env, 'NODE_ENV', DEFAULTS.NODE_ENV) || DEFAULTS.NODE_ENV;
  const logLevel = str(env, 'LOG_LEVEL', DEFAULTS.LOG_LEVEL) || DEFAULTS.LOG_LEVEL;
  if (!LOG_LEVELS.has(logLevel)) {
    throw new ConfigError(`LOG_LEVEL inválido: "${logLevel}" (use debug, info, warn, error ou silent)`);
  }

  const mention = str(env, 'BOT_MENTION', DEFAULTS.BOT_MENTION) || DEFAULTS.BOT_MENTION;
  const groupJid = str(env, 'WHATSAPP_GROUP_JID', DEFAULTS.WHATSAPP_GROUP_JID) || DEFAULTS.WHATSAPP_GROUP_JID;
  if (!/^[^@\s]+@[^@\s]+$/.test(groupJid)) {
    throw new ConfigError('WHATSAPP_GROUP_JID deve ser um JID completo, ex.: 120363415959856970@g.us');
  }

  const ownerRaw = str(env, 'OWNER_NUMBER', DEFAULTS.OWNER_NUMBER);
  const ownerJid = normalizeOwnerJid(ownerRaw);
  if (ownerRaw && !ownerJid) {
    throw new ConfigError('OWNER_NUMBER deve ser um número em formato internacional (ex.: 5521990942808) ou um JID @s.whatsapp.net');
  }

  const mcpPublicUrl = (str(env, 'MCP_PUBLIC_URL') || '').replace(/\/+$/, '');
  if (mcpPublicUrl) {
    try {
      const parsed = new URL(mcpPublicUrl);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('protocolo');
    } catch {
      throw new ConfigError('MCP_PUBLIC_URL deve ser uma URL http(s) completa, ex.: https://oportunidadeflip.onrender.com');
    }
  }

  const eventWebhookUrl = str(env, 'EVENT_WEBHOOK_URL');
  if (eventWebhookUrl) {
    try {
      const parsed = new URL(eventWebhookUrl);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('protocolo');
    } catch {
      throw new ConfigError('EVENT_WEBHOOK_URL deve ser uma URL http(s) completa');
    }
  }

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: int(env, 'PORT', Number(DEFAULTS.PORT), { min: 0, max: 65535 }),
    host: str(env, 'HOST', DEFAULTS.HOST) || DEFAULTS.HOST,
    logLevel,
    databasePath: str(env, 'DATABASE_PATH', DEFAULTS.DATABASE_PATH) || DEFAULTS.DATABASE_PATH,
    authDbPath: str(env, 'WHATSAPP_AUTH_PATH', DEFAULTS.WHATSAPP_AUTH_PATH) || DEFAULTS.WHATSAPP_AUTH_PATH,
    whatsapp: {
      enabled: bool(env, 'WHATSAPP_ENABLED', true),
      groupJid,
      mention,
      ackText: str(env, 'BOT_ACK_TEXT', DEFAULTS.BOT_ACK_TEXT) || DEFAULTS.BOT_ACK_TEXT,
      ownerJid,
      // Número do próprio bot: com ele, o pareamento usa código de 8 dígitos
      // (útil no Render Free, que não tem Shell).
      pairPhone: str(env, 'WHATSAPP_PAIR_PHONE').replace(/\D/g, ''),
    },
    auth: {
      webhookToken: str(env, 'WEBHOOK_TOKEN'),
      adminToken: str(env, 'ADMIN_TOKEN'),
    },
    mcp: {
      enabled: bool(env, 'MCP_ENABLED', true),
      staticKey: str(env, 'MCP_API_KEY'),
      publicUrl: mcpPublicUrl,
    },
    meta: {
      token: str(env, 'META_AI_TOKEN'),
      model: str(env, 'META_AI_MODEL', 'llama-3.3-70b-instruct'),
      visionModel: str(env, 'META_AI_VISION_MODEL', 'llama-4-scout-17b-16e-instruct'),
      baseUrl: (str(env, 'META_AI_BASE_URL', 'https://api.llama.com/v1') || 'https://api.llama.com/v1').replace(/\/+$/, ''),
    },
    supabase: {
      dbUrl: str(env, 'SUPABASE_DB_URL') || str(env, 'DATABASE_URL'),
      snapshotIntervalMs: int(env, 'DB_SNAPSHOT_INTERVAL_MS', Number(DEFAULTS.DB_SNAPSHOT_INTERVAL_MS), {
        min: 5000,
        max: 600_000,
      }),
    },
    events: {
      webhookUrl: eventWebhookUrl,
      webhookToken: str(env, 'EVENT_WEBHOOK_TOKEN'),
      maxAttempts: int(env, 'EVENT_MAX_ATTEMPTS', Number(DEFAULTS.EVENT_MAX_ATTEMPTS), { min: 1, max: 20 }),
      timeoutMs: int(env, 'EVENT_TIMEOUT_MS', Number(DEFAULTS.EVENT_TIMEOUT_MS), { min: 1000, max: 60000 }),
    },
  };
}
