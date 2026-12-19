import { parseMentionRequest } from '../domain/mentions.js';
import { isSuspicious, suspiciousReason } from '../domain/spoof.js';
import { parseCommand, isOwnerCommand, helpText } from '../domain/commands.js';
import {
  CalcError,
  base64Command,
  calculate,
  countText,
  hashCommand,
  makePassword,
  nowText,
  pickChoice,
  reverseText,
  rollDice,
  uuid,
} from '../domain/utilities.js';

function jidUser(jid) {
  return String(jid ?? '').split('@')[0].split(':')[0];
}

function guessMime(mediaType, raw) {
  try {
    const inner = raw?.message;
    const type = Object.keys(inner || {})[0];
    const content = type ? inner[type] : null;
    const mime = content?.mimetype;
    if (mime) return mime;
  } catch {}
  if (mediaType === 'image') return 'image/jpeg';
  if (mediaType === 'video') return 'video/mp4';
  if (mediaType === 'audio') return 'audio/ogg';
  return 'application/octet-stream';
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Handler de mensagens recebidas:
 *
 *  - Grupo (WHATSAPP_GROUP_JID): exige menção ao bot (@zip ou @<jid do bot>) OU comando "/" público.
 *  - Privado: aceita somente do dono (OWNER_NUMBER); qualquer outra pessoa é ignorada.
 *    No privado a menção é opcional e comandos "/" são aceitos.
 *
 * Em ambos os casos para pedidos de busca:
 *  1. grava o pedido na fila (inbox) de forma idempotente;
 *  2. registra um evento "pedido" para o Muse (com marcação de possível prompt injection);
 *  3. responde o texto de ack (ex.: "buscando") no mesmo chat.
 */
export function createMessageHandler({
  gateway,
  inbox,
  events = null,
  chatMap = null,
  mediaRepo = null,
  metaAi = null,
  logger,
  groupJid,
  ownerJid = null,
  mention = '@zip',
  ackText = 'buscando',
  mentionsProbe = null,
  publicUrl = '',
}) {
  async function resolveSelfIdentity() {
    if (!mentionsProbe) return { selfJids: [], selfNames: [] };
    const resolved = typeof mentionsProbe === 'function' ? await mentionsProbe() : mentionsProbe;
    return {
      selfJids: resolved?.selfJids ?? [],
      selfNames: resolved?.selfNames ?? [],
    };
  }

  function isOwnerSender(message, isPrivate) {
    if (!ownerJid) return false;
    const owner = jidUser(ownerJid);
    const ids = [message.chatJid, message.chatPn, message.authorId, message.authorPn].filter(Boolean).map(jidUser);
    if (isPrivate) return ids.includes(owner);
    return ids.includes(owner);
  }

  async function safeSend(jid, text) {
    try {
      await gateway.sendText(jid, text);
      return true;
    } catch (err) {
      logger?.warn?.('falha ao enviar mensagem', { jid, error: err });
      return false;
    }
  }

  async function ack(item, chatJid) {
    if (item.ack_enviado_em) return;
    try {
      await gateway.sendText(chatJid, ackText);
      inbox.markAck(item.id);
      logger?.info?.('ack enviado', { itemId: item.id, origem: item.origem });
    } catch (err) {
      logger?.warn?.('falha ao enviar ack', { itemId: item.id, origem: item.origem, error: err });
    }
  }

  function hasSuspiciousChars(text) {
    return /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/.test(text);
  }

  async function enqueueRequest({ pedido, origem, chatJid, sourceMessageId, remetente, remetenteId, originalText, mediaId = null, skipAck = false }) {
    const suspicious = isSuspicious(pedido) || hasSuspiciousChars(originalText);
    const suspicion = suspiciousReason(pedido) ?? (hasSuspiciousChars(originalText) ? 'caracteres invisíveis/bidi no texto' : null);

    const { created, item } = inbox.enqueue({
      texto: pedido,
      origem,
      chatJid,
      sourceMessageId,
      remetente,
      remetenteId,
      mediaId,
    });

    if (!created) {
      logger?.debug?.('pedido já existia na fila', { sourceMessageId, itemId: item.id });
      const existing = inbox.getDetailed(item.id);
      if (!existing?.ack_enviado_em) await ack(item, chatJid);
      return { action: 'duplicate', itemId: item.id, origem };
    }

    // Garante o id opaco do chat para que a resposta deste pedido possa ser roteada depois.
    chatMap?.ensure(chatJid);

    events?.add({
      type: 'pedido',
      data: {
        id: item.id,
        texto: item.texto,
        origem: item.origem,
        criado_em: item.criado_em,
        ...(mediaId ? { media_id: mediaId, media_url: `${publicUrl || ''}/media/${mediaId}`.replace('//media', '/media') } : {}),
        ...(suspicion ? { suspeito: true, motivo_suspeicao: suspicion, pedido_original: originalText } : {}),
      },
    });

    logger?.info?.('pedido enfileirado', {
      itemId: item.id,
      origem: item.origem,
      suspeito: suspicious,
      texto: item.texto.slice(0, 80),
    });

    if (!skipAck) await ack(item, chatJid);
    return { action: 'enqueued', itemId: item.id, origem, created: true };
  }

  async function handleCommand({ command, args, chatJid, origem, isPrivate, message, sourceMessageId }) {
    const owner = isOwnerSender(message, isPrivate);
    const send = (text) => safeSend(chatJid, text);

    if (command.command === 'ajuda') {
      await send(helpText({ privateChat: isPrivate && owner }));
      return { action: 'command', command: 'ajuda' };
    }

    if (command.command === 'ping') {
      await send('pong');
      return { action: 'command', command: 'ping' };
    }

    if (command.command === 'hora') {
      await send(nowText());
      return { action: 'command', command: 'hora' };
    }

    const utilities = {
      calc: () => calculate(args),
      dado: () => rollDice(args || '1d6'),
      escolher: () => pickChoice(args),
      senha: () => makePassword(args.trim() || undefined),
      uuid: () => uuid(),
      base64: () => base64Command(args),
      hash: () => hashCommand(args),
      contar: () => countText(args),
      inverter: () => reverseText(args),
    };
    if (command.command in utilities) {
      try {
        await send(utilities[command.command]());
      } catch (err) {
        await send(`❌ ${err instanceof CalcError ? err.message : 'não consegui executar esse comando'}`);
      }
      return { action: 'command', command: command.command };
    }

    if (command.command === 'buscar') {
      const pedido = args.trim();
      if (!pedido) {
        await send(`use: /buscar <o que você quer>\nexemplo: /buscar placa de vídeo RTX 3060 até R$ 1200`);
        return { action: 'command-empty', command: 'buscar' };
      }
      return enqueueRequest({
        pedido,
        origem,
        chatJid,
        sourceMessageId,
        remetente: message.author ?? (origem === 'privado' ? 'owner' : null),
        remetenteId: message.authorId ?? null,
        originalText: message.text ?? pedido,
      });
    }

    if (isOwnerCommand(command.command)) {
      // Comandos administrativos só no privado do dono (evita vazar info no grupo).
      if (!owner || !isPrivate) {
        return { action: 'ignored', reason: 'owner-command-private-only' };
      }
      return handleOwnerCommand({ command: command.command, args, send });
    }

    // Comando desconhecido: no privado avisa, no grupo ignora (pode ser de outro bot).
    if (isPrivate && owner) {
      await send(`comando desconhecido: /${command.name}\n\n${helpText({ privateChat: true })}`);
      return { action: 'unknown-command', command: command.name };
    }
    return { action: 'ignored', reason: 'unknown-command' };
  }

  async function handleOwnerCommand({ command, args, send }) {
    if (command === 'status') {
      const counts = inbox.counts();
      const wa = gateway?.status?.() ?? { state: 'unknown' };
      const lines = [
        '📊 *Status*',
        '',
        `Canal: ${wa.state ?? 'desconhecido'}`,
        `Pedidos: ${formatCounts(counts)}`,
        `Eventos: ${events?.latestSeq?.() ?? 0} (último seq)`,
      ];
      if (wa.user?.name) lines.push(`Conta: ${wa.user.name}`);
      if (wa.lastError) lines.push(`Último erro: ${wa.lastError}`);
      await send(lines.join('\n'));
      return { action: 'command', command: 'status' };
    }

    if (command === 'pedidos') {
      const status = args.trim().toLowerCase() || null;
      const allowed = ['novo', 'processando', 'respondido', 'erro'];
      if (status && !allowed.includes(status)) {
        await send(`uso: /pedidos [${allowed.join('|')}]`);
        return { action: 'command', command: 'pedidos' };
      }
      const items = inbox.listDetailed({ status, limit: 10 });
      if (items.length === 0) {
        await send(status ? `Nenhum pedido com status "${status}".` : 'Nenhum pedido na fila.');
        return { action: 'command', command: 'pedidos' };
      }
      const lines = [`📋 *Pedidos${status ? ` (${status})` : ''}*`, ''];
      for (const item of items) {
        const age = shortAge(item.criado_em);
        const preview = truncate(item.texto, 80);
        lines.push(`• [${item.status}] ${preview}`);
        lines.push(`  id: ${item.id} · ${item.origem} · ${age}`);
      }
      await send(lines.join('\n'));
      return { action: 'command', command: 'pedidos' };
    }

    if (command === 'eventos') {
      const n = Math.min(Math.max(Number.parseInt(args, 10) || 10, 1), 30);
      const items = events?.latest?.(n) ?? [];
      if (items.length === 0) {
        await send('Nenhum evento registrado.');
        return { action: 'command', command: 'eventos' };
      }
      const lines = ['📝 *Últimos eventos*', ''];
      for (const ev of [...items].reverse()) {
        const label = eventLabel(ev);
        lines.push(`• #${ev.seq} ${ev.type} — ${label}`);
      }
      await send(lines.join('\n'));
      return { action: 'command', command: 'eventos' };
    }

    if (command === 'id') {
      const lines = [
        '🪪 *Chat atual*',
        '',
        `chat: ${chatJid}`,
        `origem: ${jidUser(chatJid) === jidUser(ownerJid) ? 'privado (dono)' : 'grupo'}`,
      ];
      await send(lines.join('\n'));
      return { action: 'command', command: 'id' };
    }

    return { action: 'ignored', reason: 'unknown-owner-command' };
  }

  async function handleGroup(message, text, ctx = {}) {
    const identity = await resolveSelfIdentity();
    const parsed = parseMentionRequest({
      text,
      mention,
      selfJids: identity.selfJids,
      selfNames: identity.selfNames,
      mentionedJid: message.mentionedJid ?? [],
    });
    if (!parsed) return { action: 'ignored', reason: 'no-mention' };

    if (!parsed.pedido && ctx.mediaId && ctx.metaAi?.enabled) {
      await respondWithAi({ message, chatJid: groupJid, text, mediaId: ctx.mediaId, mediaBuffer: ctx.mediaBuffer, mediaMime: ctx.mediaMime, metaAi: ctx.metaAi, gateway, safeSend });
      return { action: 'ai-response', mediaId };
    }
    if (!parsed.pedido) {
        await safeSend(groupJid, `o que você quer que eu busque? use: ${parsed.mencionado} <pedido>\n(ex.: ${parsed.mencionado} placa de vídeo RTX 3060 até R$ 1200)`);
      return { action: 'replied-empty' };
    }

    return { origem: 'grupo', chatJid: groupJid, pedido: parsed.pedido };
  }

  async function handlePrivate(message, text, ctx = {}) {
    if (!ownerJid) return { action: 'ignored', reason: 'private-disabled' };
    if (jidUser(message.chatJid) !== jidUser(ownerJid)) {
      return { action: 'ignored', reason: 'not-owner' };
    }
    // No privado a menção é opcional: remove se presente, mas aceita texto puro.
    let pedido = text;
    if (mention) {
      const escaped = escapeRegExp(mention);
      const re = new RegExp(`${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
      pedido = text.replace(re, ' ').replace(/\s+([,.;:!?])/g, '$1');
    }
    pedido = pedido.replace(/\s+/g, ' ').trim().replace(/^[,;:\-–—]+\s*/, '').trim();
    if (!pedido && ctx.mediaId && ctx.metaAi?.enabled) {
      // conversa casual com mídia: responde com IA
      await respondWithAi({ message, chatJid: message.chatJid, text, mediaId: ctx.mediaId, mediaBuffer: ctx.mediaBuffer, mediaMime: ctx.mediaMime, metaAi: ctx.metaAi, gateway, safeSend });
      return { action: 'ai-response', mediaId: ctx.mediaId };
    }
    if (!pedido) {
      if (ctx.metaAi?.enabled && text.trim()) {
        await respondWithAi({ message, chatJid: message.chatJid, text, mediaId: ctx.mediaId, mediaBuffer: ctx.mediaBuffer, mediaMime: ctx.mediaMime, metaAi: ctx.metaAi, gateway, safeSend });
        return { action: 'ai-response', mediaId };
      }
      await safeSend(message.chatJid, 'o que você quer que eu busque? Envie o pedido ou use /ajuda.');
      return { action: 'replied-empty' };
    }
    return { origem: 'privado', chatJid: message.chatJid, pedido };
  }


  async function respondWithAi({ message, chatJid, text, mediaId, mediaBuffer, mediaMime, metaAi, gateway, safeSend }) {
    let image = null;
    if (mediaBuffer) {
      image = { mime: mediaMime || 'image/jpeg', base64: mediaBuffer.toString('base64') };
    }
    const { buildMessages } = await import('../domain/persona.js');
    const { messages } = buildMessages({ text, image });
    const result = await metaAi.complete({ messages, image, maxTokens: 500 });
    let reply = null;
    if (result && typeof result === 'string') reply = result;
    else if (result && result.error) reply = `ops, deu ruim aqui: ${result.error}`;
    if (!reply) reply = 'não consegui pensar agora, tenta de novo em instantes 😅';
    await safeSend(chatJid, reply);
    // Se houver mídia, também enfileira como pedido para o Muse (com contexto).
    if (mediaId) {
      try {
        await enqueueRequest({
          pedido: text?.trim() ? text : 'analise esta mídia',
          origem: message.chatJid === groupJid ? 'grupo' : 'privado',
          chatJid,
          sourceMessageId: message.id,
          remetente: message.author ?? null,
          remetenteId: message.authorId ?? null,
          originalText: text,
          mediaId,
          skipAck: true,
        });
      } catch (e) {
        logger?.debug?.('não enfileirou mídia', { error: e?.message });
      }
    }
  }

  return async function handleIncoming(message) {    if (!message) return { action: 'ignored', reason: 'empty' };
    if (message.fromMe === true) return { action: 'ignored', reason: 'own-message' };
    if (message.editOf) return { action: 'ignored', reason: 'edit' };

    const chatJid = message.chatJid ?? null;
    const isGroup = chatJid === groupJid;
    // Em conversas novas o WhatsApp usa @lid; o gateway tenta resolver para o PN.
    const isPrivate = !isGroup && Boolean(chatJid) && (String(chatJid).endsWith('@s.whatsapp.net') || String(chatJid).endsWith('@lid'));
    if (!isGroup && !isPrivate) return { action: 'ignored', reason: 'other-chat' };

    const text = typeof message.text === 'string' ? message.text : '';

    // Download de mídia (imagem/vídeo) se houver, para análise (Meta AI) e para o Muse.
    let mediaId = null;
    let mediaBuffer = null;
    let mediaMime = null;
    if (message.hasMedia && gateway?.downloadMedia && message.rawMessage) {
      try {
        mediaBuffer = await gateway.downloadMedia(message.rawMessage);
        mediaMime = guessMime(message.mediaType, message.rawMessage);
        if (mediaBuffer && mediaRepo?.create) {
          mediaId = mediaRepo.create({ mime: mediaMime, data: mediaBuffer });
        }
      } catch (err) {
        logger?.warn?.('falha ao baixar mídia', { error: err?.message ?? err });
      }
    }

    if (!text.trim() && !mediaId) return { action: 'ignored', reason: 'no-text' };

    const origem = isGroup ? 'grupo' : 'privado';
    const sourceMessageId = message.id ? String(message.id) : null;
    if (!sourceMessageId) {
      logger?.warn?.('mensagem sem id ignorada');
      return { action: 'ignored', reason: 'missing-id' };
    }

    // Comandos "/" (funcionam no grupo sem menção, e no privado do dono).
    const command = parseCommand(text);
    if (command) {
      // No privado, só o dono chega aqui (checado abaixo também), mas já filtramos geral.
      if (isPrivate && !isOwnerSender(message, true)) {
        return { action: 'ignored', reason: 'not-owner' };
      }
      if (!command.command) {
        if (isPrivate) {
          await safeSend(chatJid, `comando desconhecido: /${command.name}\n\n${helpText({ privateChat: true })}`);
          return { action: 'unknown-command', command: command.name };
        }
        return { action: 'ignored', reason: 'unknown-command' };
      }
      return handleCommand({ command, args: command.args, chatJid, origem, isPrivate, message, sourceMessageId });
    }

    // Fluxo normal: menção no grupo / texto livre no privado do dono.
    const ctx = { mediaId, mediaBuffer, mediaMime, metaAi };
    const classified = isGroup ? await handleGroup(message, text, ctx) : await handlePrivate(message, text, ctx);
    if (classified.action) return classified;

    // Se houver mídia e Meta AI, pode responder com opinião própria em vez de só enfileirar.
    if (mediaId && metaAi?.enabled && !classified.pedido?.trim()) {
      await respondWithAi({ message, chatJid, text, mediaId, mediaBuffer, mediaMime, metaAi, gateway, safeSend });
      return { action: 'ai-response', mediaId };
    }

    const enq = await enqueueRequest({
      pedido: classified.pedido || (mediaId ? `[mídia: ${mediaId}] ${text}`.trim() : text),
      origem: classified.origem,
      chatJid: classified.chatJid,
      sourceMessageId,
      remetente: message.author ?? (classified.origem === 'privado' ? 'owner' : null),
      remetenteId: message.authorId ?? null,
      originalText: text,
      mediaId,
      skipAck: Boolean(mediaId && metaAi?.enabled),
    });

    // Resposta com personalidade própria (Meta AI) em paralelo, quando habilitada.
    if (metaAi?.enabled && (text.trim() || mediaId)) {
      // não bloqueia o ack/envio principal
      respondWithAi({ message, chatJid: classified.chatJid, text, mediaId, mediaBuffer, mediaMime, metaAi, gateway, safeSend }).catch((e) => {
        logger?.debug?.('falha na resposta IA', { error: e?.message });
      });
    }
    return enq;
  };
}

function formatCounts(counts = {}) {
  const keys = ['novo', 'processando', 'respondido', 'erro'];
  const parts = keys
    .filter((key) => (counts[key] ?? 0) > 0 || key === 'novo')
    .map((key) => `${key}: ${counts[key] ?? 0}`);
  return parts.length > 0 ? parts.join(' · ') : 'vazio';
}

function truncate(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function shortAge(iso) {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}

function eventLabel(event) {
  const data = event?.data ?? {};
  if (event.type === 'pedido') return truncate(data.texto ?? '', 60);
  if (data.tipo === 'oferta_enviada') return truncate(data.oferta?.titulo ?? 'oferta', 60);
  if (data.tipo === 'pedido_respondido') return `pedido ${String(data.pedido_id ?? '').slice(0, 8)}`;
  if (data.tipo === 'falha_envio') return truncate(data.erro ?? 'falha', 60);
  return data.tipo ?? '';
}
