import { DisconnectReason, downloadMediaMessage } from 'baileys';
import { isIgnorableMessage, toIncomingMessage } from './extract.js';

const FATAL_STATUS = new Set([
  DisconnectReason?.loggedOut ?? 401,
  DisconnectReason?.forbidden ?? 403,
  DisconnectReason?.multideviceMismatch ?? 411,
  DisconnectReason?.connectionReplaced ?? 440,
]);

const RESTART_REQUIRED = DisconnectReason?.restartRequired ?? 515;

/**
 * Extrai o código de desconexão de um erro do Baileys (Boom ou Error comum).
 */
export function disconnectStatusCode(error) {
  return error?.output?.statusCode ?? error?.statusCode ?? error?.data?.statusCode ?? null;
}

/**
 * Gateway WhatsApp sobre Baileys.
 *
 * Mantém um socket conectado, reconecta quando necessário (exceto erros
 * "fatais" que exigem uma pessoa: logout, forbidden, 440) e emite mensagens
 * recebidas do grupo via messages.upsert.
 *
 * Interface pública usada pelo resto do sistema:
 *   - sendText(jid, text, { mentions, quoted })
 *   - status()
 *   - identity()            -> { id, selfJids, selfNames }
 *   - restart()             -> derruba o socket atual e reconecta
 *   - fetchGroupMetadata(jid)
 */
export function createBaileysGateway({
  connect,
  config,
  logger,
  groupJid = config.whatsapp.groupJid,
  groupMetadata = null,
  onIncoming = null,
  reconnectDelayMs = 3000,
  watchdog = null,
} = {}) {
  if (typeof connect !== 'function') {
    throw new Error('createBaileysGateway requer connect()');
  }

  let sock = null;
  let state = 'starting';
  let user = null;
  let qr = null;
  let lastError = null;
  let lastEventAt = null;
  let reconnectTimer = null;
  let stopped = true;
  let closeAuth = null;
  let saveCreds = null;
  let connectPromise = null;
  let reconnectCount = 0;
  let lastPairRequestAt = 0;
  let pairingCode = null;
  let pairRequestedOnce = false;
  let isRegistered = () => Boolean(sock?.authState?.creds?.registered);
  const groupCache = new Map();
  const ownedJids = new Set();
  const recentActivity = [];

  function recordActivity(entry) {
    recentActivity.push({ at: new Date().toISOString(), ...entry });
    if (recentActivity.length > 30) recentActivity.shift();
  }

  function touch() {
    lastEventAt = new Date().toISOString();
    watchdog?.touch?.();
  }

  function setState(next) {
    state = next;
    touch();
  }

  function rememberOwnJid(jid) {
    if (jid) ownedJids.add(String(jid));
  }

  function jidUser(jid) {
    return String(jid ?? '').split('@')[0].split(':')[0];
  }

  /**
   * No grupo, o WhatsApp costuma mencionar pelo LID (@lid), não pelo telefone.
   * Descobrimos o(s) nosso(s) identificador(es) olhando os participantes do grupo
   * e comparando com o nosso número.
   */
  function absorbGroupIdentity(meta) {
    const ownUsers = new Set([...ownedJids, sock?.user?.id, user?.id, user?.lid]
      .filter(Boolean)
      .map(jidUser));
    for (const participant of meta?.participants ?? []) {
      const ids = [participant?.id, participant?.lid, participant?.phoneNumber, participant?.jid].filter(Boolean).map(String);
      if (ids.some((jid) => ownUsers.has(jidUser(jid)))) {
        for (const jid of ids) rememberOwnJid(jid);
      }
    }
  }

  async function resolveOwnLid() {
    const mapping = sock?.signalRepository?.lidMapping;
    const phone = jidUser(sock?.user?.id ?? user?.id ?? '');
    if (!mapping?.getLIDForPN || !phone) return null;
    try {
      const lid = await mapping.getLIDForPN(phone + '@s.whatsapp.net');
      return lid ? String(lid) : null;
    } catch (err) {
      logger?.debug?.('não consegui resolver LID próprio', { error: err?.message ?? err });
      return null;
    }
  }

  async function collectIdentity() {
    const id = sock?.user?.id ?? user?.id ?? null;
    const selfJids = new Set([...ownedJids]);
    if (id) selfJids.add(String(id));
    if (user?.lid) selfJids.add(String(user.lid));
    if (user?.id) selfJids.add(String(user.id));
    const ownLid = await resolveOwnLid();
    if (ownLid) {
      rememberOwnJid(ownLid);
      selfJids.add(ownLid);
    }
    // "5521979880921:12@s.whatsapp.net" -> também aceita "5521979880921@s.whatsapp.net"
    for (const jid of [...selfJids]) {
      selfJids.add(jid.replace(/:\d+@/, '@'));
    }
    const selfNames = [];
    if (user?.name) selfNames.push(String(user.name));
    return { id, selfJids: [...selfJids], selfNames };
  }

  async function fetchGroupMeta(jid) {
    if (groupMetadata) {
      const meta = await groupMetadata(jid);
      if (meta) groupCache.set(jid, meta);
      return meta ?? null;
    }
    if (typeof sock?.groupMetadata !== 'function') return groupCache.get(jid) ?? null;
    try {
      const meta = await sock.groupMetadata(jid);
      groupCache.set(jid, meta);
      return meta;
    } catch (err) {
      logger?.warn?.('falha ao obter metadados do grupo', { error: err });
      return groupCache.get(jid) ?? null;
    }
  }

  async function handleConnectionUpdate(update) {
    touch();
    if (update?.qr) {
      qr = update.qr;
      setState('qr');
      if (config.whatsapp.pairPhone && !isRegistered() && !pairRequestedOnce) {
        // Pede o código UMA vez: cada novo pedido invalida o código anterior,
        // então regenerar a cada QR faz o código digitado já estar expirado.
        pairRequestedOnce = true;
        requestPairingCode(config.whatsapp.pairPhone).catch((err) => {
          pairRequestedOnce = false;
          logger?.warn?.('falha ao pedir código de pareamento', { error: err?.message ?? err });
        });
      } else {
        logger?.warn?.('QR code gerado — escaneie em WhatsApp > Aparelhos conectados para parear o bot');
      }
    }
    if (update?.connection === 'open') {
      qr = null;
      pairingCode = null;
      user = sock?.user ?? user;
      rememberOwnJid(user?.id);
      rememberOwnJid(user?.lid);
      lastError = null;
      setState('open');
      logger?.info?.('WhatsApp conectado', { user: user?.id ?? null, name: user?.name ?? null });
      fetchGroupMeta(groupJid).then((meta) => absorbGroupIdentity(meta)).catch(() => {});
    }
    if (update?.connection === 'close') {
      const statusCode = disconnectStatusCode(update?.lastDisconnect?.error);
      const reason = update?.lastDisconnect?.error?.message ?? null;
      lastError = { statusCode, reason, at: new Date().toISOString() };
      const fatal = FATAL_STATUS.has(statusCode);
      setState(fatal ? 'fatal' : 'closed');
      logger?.warn?.('conexão WhatsApp fechada', { statusCode, reason, fatal });
      if (!fatal && !stopped) {
        scheduleReconnect(statusCode === RESTART_REQUIRED ? 0 : reconnectDelayMs);
      }
    }
  }

  function scheduleReconnect(delayMs) {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      if (stopped) return;
      reconnectCount += 1;
      connectSocket().catch((err) => logger?.error?.('falha ao reconectar Baileys', { error: err }));
    }, delayMs);
    reconnectTimer.unref?.();
  }

  function bindSocket(instance) {
    const ev = instance?.ev;
    ev?.on?.('connection.update', (update) => {
      handleConnectionUpdate(update).catch((err) => logger?.error?.('erro no connection.update', { error: err }));
    });
    ev?.on?.('creds.update', () => {
      if (saveCreds) Promise.resolve(saveCreds()).catch((err) => logger?.warn?.('falha ao salvar creds', { error: err }));
    });
    ev?.on?.('groups.update', (updates) => {
      for (const update of updates ?? []) {
        if (update?.id && groupCache.has(update.id)) {
          groupCache.set(update.id, { ...groupCache.get(update.id), ...update });
        }
      }
    });
    ev?.on?.('messages.upsert', (event) => {
      touch();
      handleUpsert(event).catch((err) => logger?.error?.('erro no messages.upsert', { error: err }));
    });
  }

  const pnCache = new Map();

  async function resolvePn(jid) {
    if (!jid) return jid ?? null;
    if (!String(jid).endsWith('@lid')) return String(jid);
    if (pnCache.has(String(jid))) return pnCache.get(String(jid));
    const mapping = sock?.signalRepository?.lidMapping;
    if (!mapping?.getPNForLID) return null;
    try {
      const pn = await mapping.getPNForLID(String(jid));
      const value = pn ? String(pn) : null;
      if (value) pnCache.set(String(jid), value);
      return value;
    } catch (err) {
      logger?.debug?.('não consegui resolver LID para PN', { error: err?.message ?? err });
      return null;
    }
  }

  async function handleUpsert(event) {
    if (!event || event.type !== 'notify') return;
    for (const raw of event.messages ?? []) {
      const key = raw?.key ?? {};
      const remoteJid = key.remoteJid ?? null;
      if (!remoteJid) continue;
      if (key.fromMe === true) {
        recordActivity({ chat: 'own', reason: 'fromMe' });
        continue;
      }
      if (key.remoteJidAlt) rememberOwnJid(key.remoteJidAlt);
      const isGroup = remoteJid === groupJid;
      const isPrivateP2P = remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid');
      if (!isGroup && !isPrivateP2P) {
        recordActivity({ chat: remoteJid.endsWith('@g.us') ? 'outro-grupo' : 'outro', reason: 'other-chat', jid: remoteJid });
        continue;
      }
      if (isIgnorableMessage(raw?.message)) {
        recordActivity({ chat: isGroup ? 'grupo' : 'privado', reason: 'ignorable' });
        continue;
      }
      const message = toIncomingMessage(raw);
      if (isPrivateP2P && message.authorId && message.authorId.endsWith('@s.whatsapp.net')) {
        rememberOwnJid(message.authorId);
      }
      // Mensagens modernas chegam com @lid no lugar do telefone. Resolvemos para
      // o PN quando possível, senão o bot não reconhece nem o grupo nem o dono.
      message.chatPn = await resolvePn(remoteJid);
      message.authorPn = await resolvePn(message.authorId);
      if (message.chatPn && message.chatPn.endsWith('@s.whatsapp.net') && message.chatPn === message.chatJid) {
        // nada
      }
      let result = null;
      if (onIncoming) result = await onIncoming(message, raw);
      recordActivity({
        chat: isGroup ? 'grupo' : 'privado',
        text: String(message.text ?? '').slice(0, 60),
        mentioned: (message.mentionedJid ?? []).length,
        action: result?.action ?? null,
        reason: result?.reason ?? null,
        command: result?.command ?? null,
      });
    }
  }

  /**
   * Pede um código de pareamento de 8 dígitos para o número informado.
   * Usado quando não há Shell (Render Free) para rodar o script de pareamento.
   */
  async function requestPairingCode(phone) {
    const digits = String(phone ?? '').replace(/\D/g, '');
    if (!/^\d{10,15}$/.test(digits)) {
      throw new Error('Informe o número em formato internacional, só dígitos, ex.: 5521999999999');
    }
    if (!sock) throw new Error('socket do WhatsApp ainda não foi iniciado');
    if (isRegistered()) return { code: null, registered: true };
    if (typeof sock.requestPairingCode !== 'function') throw new Error('pareamento por código indisponível');
    lastPairRequestAt = Date.now();
    const code = await sock.requestPairingCode(digits);
    pairingCode = code;
    logger?.warn?.('==================================================');
    logger?.warn?.(`CÓDIGO DE PAREAMENTO: ${code}`);
    logger?.warn?.('Digite em WhatsApp > Aparelhos conectados > Vincular com número de telefone');
    logger?.warn?.('==================================================');
    return { code, registered: false };
  }

  async function connectSocket() {
    if (connectPromise) return connectPromise;
    connectPromise = (async () => {
      const result = await connect({ logger });
      if (result?.saveCreds) saveCreds = result.saveCreds;
      if (result?.closeAuth) closeAuth = result.closeAuth;
      if (result?.isRegistered) isRegistered = result.isRegistered;
      sock = result.sock ?? result;
      if (sock?.user?.id) rememberOwnJid(sock.user.id);
      if (sock?.user?.lid) rememberOwnJid(sock.user.lid);
      bindSocket(sock);
      setState('connecting');
      return sock;
    })();
    try {
      return await connectPromise;
    } finally {
      connectPromise = null;
    }
  }

  async function shutdownSocket() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    try {
      sock?.end?.();
    } catch {
      // ignora
    }
    sock = null;
  }

  async function init() {
    if (!stopped) return;
    stopped = false;
    await connectSocket();
  }

  async function stop() {
    stopped = true;
    watchdog?.stop?.();
    await shutdownSocket();
    setState('stopped');
    try {
      closeAuth?.();
    } catch {
      // ignora
    }
    closeAuth = null;
  }

  return {
    /** Inicia o gateway (idempotente). */
    start: init,

    /** Encerra o gateway e libera a sessão SQLite. */
    stop,

    /** Derruba o socket atual (sem encerrar a sessão) e reconecta. */
    async restart() {
      if (stopped) {
        await init();
        return;
      }
      reconnectCount += 1;
      await shutdownSocket();
      setState('reconnecting');
      await connectSocket();
      watchdog?.start?.();
    },

    startWatchdog() {
      watchdog?.start?.();
    },

    /**
     * Envia texto para um JID (grupo ou contato).
     * Em grupos, faz @menções quando `mentions` é informado.
     */
    async sendText(jid, text, { mentions, quoted } = {}) {
      if (!sock) throw new Error('WhatsApp não está conectado');
      if (!jid) throw new Error('Destino do envio não definido');
      const payload = { text };
      if (Array.isArray(mentions) && mentions.length > 0) payload.mentions = mentions;
      if (quoted) payload.quoted = quoted;
      const sent = await sock.sendMessage(jid, payload);
      return { id: sent?.key?.id ?? null, status: 'sent' };
    },

    async sendImage(jid, buffer, { caption = null, mimetype = 'image/jpeg' } = {}) {
      if (!sock) throw new Error('WhatsApp não está conectado');
      if (!jid) throw new Error('Destino do envio não definido');
      const payload = { image: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer), mimetype };
      if (caption) payload.caption = caption;
      const sent = await sock.sendMessage(jid, payload);
      return { id: sent?.key?.id ?? null, status: 'sent' };
    },

    async downloadMedia(rawMessage) {
      if (!sock) throw new Error('WhatsApp não está conectado');
      try {
        const buffer = await downloadMediaMessage(rawMessage, 'buffer', {}, {
          logger: { level: 'silent', child: () => ({}) },
          reuploadRequest: sock.updateMediaMessage,
        });
        return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      } catch (err) {
        // Fallback sem reupload (alguns servidores de mídia exigem reupload; tenta direto).
        const buffer = await downloadMediaMessage(rawMessage, 'buffer', {});
        return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      }
    },

    async requestPairingCode(phone) {
      return requestPairingCode(phone);
    },

    async fetchGroupMetadata(jid) {
      return fetchGroupMeta(jid);
    },

    async groupParticipants(jid) {
      const meta = await fetchGroupMeta(jid);
      return meta?.participants ?? [];
    },

    async identity() {
      return collectIdentity();
    },

    status() {
      return {
        state,
        user: user ? { id: user.id ?? null, name: user.name ?? null } : null,
        qrPending: Boolean(qr),
        qr: qr ?? null,
        pairingCode,
        lastError,
        lastEventAt,
        reconnects: reconnectCount,
        recentActivity: [...recentActivity],
      };
    },

    /** Exposto para testes e para o health check. */
    get socket() {
      return sock;
    },
  };
}
