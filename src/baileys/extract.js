import { getContentType } from 'baileys';

/**
 * Desembrulha wrappers (ephemeral, viewOnce, documentWithCaption) ate chegar
 * no proto.IMessage real.
 */
function unwrap(message) {
  if (!message) return message;
  let inner = message;
  for (let depth = 0; depth < 4; depth += 1) {
    const next = inner.ephemeralMessage?.message
      ?? inner.viewOnceMessage?.message
      ?? inner.viewOnceMessageV2?.message
      ?? inner.documentWithCaptionMessage?.message;
    if (!next) break;
    inner = next;
  }
  return inner;
}

/**
 * Extrai texto legivel de mensagens Baileys (proto.IMessage).
 */
export function extractMessageText(message) {
  const inner = unwrap(message);
  if (!inner) return null;
  const type = getContentType(inner);
  if (!type) return null;
  if (type === 'conversation') return inner.conversation ?? null;
  if (type === 'extendedTextMessage') return inner.extendedTextMessage?.text ?? null;
  if (type === 'imageMessage') return inner.imageMessage?.caption ?? null;
  if (type === 'videoMessage') return inner.videoMessage?.caption ?? null;
  if (type === 'documentMessage') return inner.documentMessage?.caption ?? null;
  return null;
}

/**
 * Indica se o WAMessage e uma edicao (protocolMessage MESSAGE_EDIT = 14).
 */
export function isEditMessage(rawMessage) {
  const inner = unwrap(rawMessage?.message);
  const type = inner?.protocolMessage?.type;
  return Number(type) === 14 || Boolean(inner?.editedMessage);
}

/**
 * IDs (key.id) de mensagens de edicao/revogacao apontam para a mensagem alvo.
 * Retorna o id do proprio WAMessage.
 */
export function extractOwnId(rawMessage) {
  const id = rawMessage?.key?.id;
  return id ? String(id) : null;
}

/**
 * Para mensagens de edicao/revogacao: o id da mensagem alvo (protocolMessage.key.id).
 */
export function extractProtocolTargetId(rawMessage) {
  const inner = unwrap(rawMessage?.message);
  const target = inner?.protocolMessage?.key?.id;
  if (target) return String(target);
  return extractOwnId(rawMessage);
}

/**
 * Indica se o proto.IMessage deve ser ignorado (protocolo/sistema/sem tipo).
 */
export function isIgnorableMessage(message) {
  const inner = unwrap(message);
  if (!inner) return true;
  if (inner.protocolMessage) return true;
  if (inner.senderKeyDistributionMessage) return true;
  if (!getContentType(inner)) return true;
  return false;
}

/**
 * Extrai os JIDs mencionados (contextInfo.mentionedJid) de texto/caption.
 */
export function extractMentionedJids(message) {
  const inner = unwrap(message);
  if (!inner) return [];
  const type = getContentType(inner);
  const content = type && typeof inner[type] === 'object' ? inner[type] : null;
  const list = content?.contextInfo?.mentionedJid;
  return Array.isArray(list) ? list.map(String) : [];
}

/**
 * Retorna o tipo de mídia presente na mensagem (image/video/document) ou null.
 */
export function extractMediaType(message) {
  const inner = unwrap(message);
  if (!inner) return null;
  const type = getContentType(inner);
  if (type === 'imageMessage') return 'image';
  if (type === 'videoMessage') return 'video';
  if (type === 'documentMessage') return 'document';
  if (type === 'audioMessage') return 'audio';
  if (type === 'stickerMessage') return 'sticker';
  return null;
}

/**
 * Converte um WAMessage do Baileys no formato interno "message" usado pelo handler.
 */
export function toIncomingMessage(rawMessage) {
  const key = rawMessage?.key ?? {};
  const text = extractMessageText(rawMessage?.message);
  const participant = key.participant ?? key.remoteJid ?? null;
  const mentionedJid = extractMentionedJids(rawMessage?.message);
  const edit = isEditMessage(rawMessage);
  const mediaType = extractMediaType(rawMessage?.message);
  return {
    id: extractOwnId(rawMessage),
    fromMe: key.fromMe === true,
    chatJid: key.remoteJid ?? null,
    authorId: participant,
    author: rawMessage?.pushName ?? null,
    timestamp: rawMessage?.messageTimestamp
      ? new Date(Number(rawMessage.messageTimestamp) * 1000).toISOString()
      : new Date().toISOString(),
    text: text ?? '',
    mentionedJid,
    editOf: edit ? extractProtocolTargetId(rawMessage) : undefined,
    mediaType,
    hasMedia: Boolean(mediaType),
    rawMessage,
  };
}
