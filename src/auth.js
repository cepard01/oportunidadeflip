import crypto from 'node:crypto';

/**
 * Autenticação por Bearer token (comparação em tempo constante).
 */

export function timingSafeEquals(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function extractBearer(req) {
  const header = req.get('authorization');
  if (header && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const alt = req.get('x-api-key');
  return alt ? String(alt).trim() : '';
}

/** Verifica se o token de requisição é uma das chaves válidas (string ou lista). */
export function matchesAnyToken(provided, validTokens) {
  if (!provided) return false;
  const list = Array.isArray(validTokens) ? validTokens : [validTokens];
  return list.some((token) => Boolean(token) && timingSafeEquals(provided, token));
}

export function generateToken(prefix = 'ofk') {
  return `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
}

/** SHA-256 hex (para armazenar apenas o hash de chaves de API). */
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Normaliza um chat_id público opaco.
 * Aceita apenas letras/números/_/- (o formato real é "chat_" + 16 hex).
 */
export function isOpaqueChatId(value) {
  return typeof value === 'string' && /^chat_[0-9a-f]{8,32}$/i.test(value);
}

/** Gera "chat_" + 16 hex a partir de um JID (determinístico). */
export function hashChatJid(jid, { salt = '' } = {}) {
  const normalized = String(jid ?? '').trim().toLowerCase();
  const digest = crypto.createHash('sha256').update(`${salt}:${normalized}`).digest('hex');
  return `chat_${digest.slice(0, 16)}`;
}
