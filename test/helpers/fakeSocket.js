import { EventEmitter } from 'node:events';

/**
 * Socket Baileys falso: EventEmitter com ev, user, sendMessage e groupMetadata.
 */
export function createFakeSocket({ user = { id: '5521979880921:12@s.whatsapp.net', name: 'zip', lid: '999888777@lid' }, group } = {}) {
  const sent = [];
  const sock = {
    user,
    ev: new EventEmitter(),
    sent,
    async sendMessage(jid, content) {
      sent.push({ jid, content });
      return { key: { id: `OUT-${sent.length}`, remoteJid: jid, fromMe: true }, status: 1 };
    },
    async groupMetadata(jid) {
      return group ?? { id: jid, subject: 'teste', participants: [] };
    },
    end() {
      sock.ended = true;
    },
    ended: false,
  };
  return sock;
}

/**
 * Cria a função connect() esperada pelo createBaileysGateway usando um socket falso.
 */
export function fakeConnectFactory(socketOptions = {}) {
  const sockets = [];
  const connect = async () => {
    const sock = createFakeSocket(socketOptions);
    sockets.push(sock);
    return { sock, saveCreds: async () => {}, closeAuth: () => {} };
  };
  return { connect, sockets };
}
