#!/usr/bin/env node
/**
 * Pareia o bot por código de 8 dígitos (sem QR).
 * Uso: node --env-file-if-exists=.env scripts/baileys-pair.js 5521999999999
 * Depois: npm start (a sessão fica salva em WHATSAPP_AUTH_PATH).
 */
import { loadConfig } from '../src/config.js';
import { createSupabasePool, ensureSupabaseSchema } from '../src/db/supabase.js';
import { createLogger } from '../src/logger.js';
import { pairWithCode } from '../src/baileys/pairing.js';

const config = loadConfig(process.env);
const supabasePool = config.supabase.dbUrl
  ? createSupabasePool({ connectionString: config.supabase.dbUrl })
  : null;
if (supabasePool) await ensureSupabaseSchema(supabasePool);
const phone = process.argv[2];
if (!phone) {
  console.error('Uso: node --env-file-if-exists=.env scripts/baileys-pair.js <numero-internacional>');
  process.exit(1);
}

const logger = createLogger({ level: 'info' });
let result;
try {
  result = await pairWithCode(phone, { authDbPath: config.whatsapp.authDbPath, supabasePool, logger });
} catch (err) {
  console.error(`Falha ao gerar código: ${err.message}`);
  process.exit(1);
}

console.log(`\nCódigo de pareamento: ${result.code}`);
console.log('No WhatsApp do celular: Configurações > Aparelhos conectados > Vincular com código de telefone.\n');

const timeout = setTimeout(() => {
  console.error('Tempo esgotado aguardando pareamento.');
  process.exit(1);
}, 120_000);

result.sock.ev.on('connection.update', async (update) => {
  if (update?.connection === 'open') {
    clearTimeout(timeout);
    console.log('Pareado com sucesso! Encerrando este script; rode `npm start` para subir o bot.');
    try {
      result.sock.end();
    } catch {
      // ignora
    }
    setTimeout(() => process.exit(0), 500);
  }
});
