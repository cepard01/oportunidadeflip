import pino from 'pino';
import { createBaileysSocket } from './client.js';

/**
 * Pareia o bot por código de 8 dígitos (sem QR).
 * O código deve ser digitado no WhatsApp do celular em
 * Configurações > Aparelhos conectados > Vincular com código de telefone.
 */
export async function pairWithCode(phoneNumber, { authDbPath, supabasePool, logger } = {}) {
  if (!phoneNumber || !/^\d{10,15}$/.test(String(phoneNumber))) {
    throw new Error('Informe o número em formato internacional, só dígitos, ex.: 5521999999999');
  }
  const { sock, saveCreds, closeAuth } = await createBaileysSocket({
    authDbPath,
    supabasePool,
    logger: pino({ level: process.env.BAILEYS_LOG_LEVEL ?? 'warn' }),
  });

  sock.ev.on('creds.update', saveCreds);

  const code = await sock.requestPairingCode(String(phoneNumber));
  logger?.info?.('Código de pareamento gerado', { code });

  return { sock, code, closeAuth };
}
