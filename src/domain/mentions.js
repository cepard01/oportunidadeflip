/**
 * Detecção da menção ao bot e extração do pedido.
 *
 * O Baileys/WhatsApp representam menções de grupo de duas formas:
 *  - texto `@<jid>` (ex.: "@5521979880921" ou "@141407738134630") com `contextInfo.mentionedJid`;
 *  - texto `@<número do remetente>` com `contextInfo.mentionedJid` contendo o JID do participante.
 *  - às vezes o texto vem apenas com "@nip" (pushName) quando o cliente não expandiu.
 *
 * `parseMentionRequest` aceita:
 *  - `mention`: string fixa (ex.: "@zip") para testes/compatibilidade;
 *  - `selfJids`: lista de JIDs do próprio bot (ex.: ["5521979880921@s.whatsapp.net", "...@lid"]);
 *  - `selfNames`: nomes possíveis do bot (ex.: ["zip"]), usados como "@zip";
 *  - `mentionedJid`: lista de JIDs marcados na mensagem (contextInfo.mentionedJid).
 */

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function jidUser(jid) {
  return String(jid ?? '').split('@')[0].split(':')[0];
}

/**
 * Retorna o "alvo" textual que identifica uma menção ao bot, se houver:
 *  - um dos selfJids presente em mentionedJid;
 *  - ou o texto contendo "@zip" (selfNames[0]) / "@<user>" de um selfJid.
 */
export function resolveBotMention({ text, mention, selfJids = [], selfNames = [], mentionedJid = [] } = {}) {
  const cleanText = typeof text === 'string' ? text : '';
  const self = selfJids.map(String).filter(Boolean);
  const selfUsers = new Set(self.map(jidUser));

  // 1) menção estruturada: mentionedJid intersecta selfJids (compara por usuário; cobre :device e @lid vs @s.whatsapp.net)
  const mentioned = Array.isArray(mentionedJid) ? mentionedJid.map(String) : [];
  for (const jid of mentioned) {
    if (self.includes(jid) || selfUsers.has(jidUser(jid))) {
      // alvo pode aparecer como "@<user>" no texto
      const user = jidUser(jid);
      const candidates = new Set([`@${user}`, ...selfNames.map((n) => `@${String(n).replace(/^@/, '')}`)]);
      if (mention) candidates.add(mention.toLowerCase());
      for (const candidate of candidates) {
        const re = new RegExp(`${escapeRegExp(candidate)}(?![\\p{L}\\p{N}_])`, 'iu');
        const m = re.exec(cleanText);
        if (m) return { alvo: m[0], origem: 'mentionedJid' };
      }
      return { alvo: `@${user}`, origem: 'mentionedJid' };
    }
  }

  // 2) menção textual fixa (ex.: "@zip")
  const fixed = mention || (selfNames[0] ? `@${String(selfNames[0]).replace(/^@/, '')}` : null);
  if (fixed) {
    const re = new RegExp(`${escapeRegExp(fixed)}(?![\\p{L}\\p{N}_])`, 'iu');
    const m = re.exec(cleanText);
    if (m) return { alvo: m[0], origem: 'texto' };
  }

  // 3) menção textual "@<user>" de um selfJid (quando mentionedJid não veio)
  for (const jid of self) {
    const user = jidUser(jid);
    if (!user || !/^\d+$/.test(user)) continue;
    const re = new RegExp(`@${escapeRegExp(user)}(?![\\p{L}\\p{N}_])`, 'u');
    const m = re.exec(cleanText);
    if (m) return { alvo: m[0], origem: 'texto-jid' };
  }

  return null;
}

/**
 * Extrai o pedido removendo o alvo da menção.
 * Retorna null se a mensagem não menciona o bot; `pedido` vazio se só mencionou.
 */
export function parseMentionRequest(input, mention = '@zip') {
  const opts = typeof input === 'object' && input !== null
    ? { mention, ...input }
    : { text: input, mention };
  const text = typeof opts.text === 'string' ? opts.text : '';
  if (!text) return null;

  // Compatibilidade: chamada simples parseMentionRequest(texto, "@zip") sem selfJids.
  const resolved = resolveBotMention({
    text,
    mention: opts.mention,
    selfJids: opts.selfJids,
    selfNames: opts.selfNames,
    mentionedJid: opts.mentionedJid,
  });
  if (!resolved) return null;

  const re = new RegExp(`${escapeRegExp(resolved.alvo)}(?![\\p{L}\\p{N}_])`, 'giu');
  const pedido = text
    .replace(re, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[,;:\-–—]+\s*/, '')
    .trim();

  return { pedido, mencionado: resolved.alvo, origem: resolved.origem };
}
