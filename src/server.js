import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { openDatabase } from './db/index.js';
import { createInboxRepo } from './db/inboxRepo.js';
import { createOffersRepo } from './db/offersRepo.js';
import { createEventsRepo } from './db/eventsRepo.js';
import { createApiKeysRepo } from './db/apiKeysRepo.js';
import { createChatMap } from './db/chatMap.js';
import { createMediaRepo } from './db/mediaRepo.js';
import { createBaileysSocket } from './baileys/client.js';
import { createBaileysGateway } from './baileys/waGateway.js';
import { startWatchdog } from './baileys/watchdog.js';
import { createMessageHandler } from './worker/handler.js';
import { createMetaAiClient } from './ai/meta.js';
import { createEventService, createEventDispatcher } from './worker/events.js';
import { createSupabasePool, ensureSupabaseSchema, describeDatabaseUrl, connectionHint } from './db/supabase.js';
import { createPgBlobStore } from './db/pgBlobStore.js';
import { restoreDatabase, snapshotDatabase, startSnapshotLoop } from './db/appState.js';

async function main() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`Configuração inválida: ${err.message}`);
      process.exit(1);
    }
    throw err;
  }

  const logger = createLogger({ level: config.logLevel, base: { service: 'oportunidadeflip' } });

  // Supabase: sessão do WhatsApp (write-through) + snapshot do SQLite da app.
  const supabasePool = config.supabase.dbUrl
    ? createSupabasePool({ connectionString: config.supabase.dbUrl, logger })
    : null;
  let blobStore = null;
  if (supabasePool) {
    logger.info('conectando ao Supabase', { host: describeDatabaseUrl(config.supabase.dbUrl) });
    try {
      await ensureSupabaseSchema(supabasePool);
      blobStore = createPgBlobStore(supabasePool);
      await restoreDatabase({ blobStore, databasePath: config.databasePath, logger });
    } catch (err) {
      const hint = connectionHint(err);
      logger.error('falha ao conectar no Supabase', { error: err?.message ?? err, code: err?.code, hint });
      if (hint) console.error(`\n[Supabase] ${hint}\n`);
      await supabasePool.end().catch(() => {});
      process.exit(1);
    }
    logger.info('Supabase configurado: sessão e banco serão persistidos no Postgres');
  } else {
    logger.warn('SUPABASE_DB_URL ausente: usando disco local (no Render Free os dados somem a cada deploy)');
  }

  const db = openDatabase(config.databasePath);
  const snapshotLoop = blobStore
    ? startSnapshotLoop({
        blobStore,
        getDb: () => db,
        intervalMs: config.supabase.snapshotIntervalMs,
        logger,
      })
    : null;
  const inbox = createInboxRepo(db);
  const offers = createOffersRepo(db);
  const events = createEventsRepo(db);
  const apiKeysRepo = createApiKeysRepo(db);
  const chatMap = createChatMap(db, { salt: config.mcp.publicUrl, logger });
  const mediaRepo = createMediaRepo(db);
  const eventsService = createEventService({ events, offers, inbox, logger });
  const dispatcher = createEventDispatcher({ events, config, logger });
  const metaAi = createMetaAiClient({
    token: config.meta.token,
    baseUrl: config.meta.baseUrl,
    model: config.meta.model,
    visionModel: config.meta.visionModel,
  });

  const requeued = inbox.requeueProcessing();
  if (requeued > 0) logger.warn('itens presos em "processando" devolvidos para "novo"', { requeued });

  const activeKeys = apiKeysRepo.list().filter((key) => !key.revoked_at).length;
  if (!config.mcp.enabled) {
    logger.warn('MCP_ENABLED=false: API/MCP do Muse desabilitados');
  } else if (activeKeys === 0 && !config.mcp.staticKey) {
    logger.warn('nenhuma chave de API do Muse: crie com `npm run apikey create` (API/MCP responderão 503)');
  }
  if (!config.whatsapp.ownerJid) {
    logger.warn('OWNER_NUMBER não configurado: o privado do bot ficará desabilitado');
  }
  if (config.isProduction && !config.auth.webhookToken) {
    logger.warn('WEBHOOK_TOKEN não configurado: /webhook/cepo responderá 503 em produção');
  }
  if (!config.auth.adminToken) {
    logger.debug('ADMIN_TOKEN não configurado: /admin responderá 503');
  }
  if (config.mcp.enabled) {
    chatMap.ensure(config.whatsapp.groupJid);
    if (config.whatsapp.ownerJid) chatMap.ensure(config.whatsapp.ownerJid);
  }

  if (!supabasePool) fs.mkdirSync(path.dirname(path.resolve(config.authDbPath)), { recursive: true });

  const runtime = { gateway: null };
  const handleIncoming = createMessageHandler({
    gateway: { sendText: (...args) => runtime.gateway.sendText(...args), downloadMedia: (...args) => runtime.gateway.downloadMedia(...args) },
    inbox,
    events,
    chatMap,
    mediaRepo,
    metaAi,
    logger,
    publicUrl: config.mcp.publicUrl,
    groupJid: config.whatsapp.groupJid,
    ownerJid: config.whatsapp.ownerJid,
    mention: config.whatsapp.mention,
    ackText: config.whatsapp.ackText,
    mentionsProbe: () => runtime.gateway.identity(),
  });

  const watchdog = startWatchdog({
    getSocket: () => runtime.gateway?.socket,
    connect: () => runtime.gateway?.restart?.(),
    intervalMs: 120_000,
    maxIdleMs: 8 * 60_000,
    logger,
  });

  const gateway = createBaileysGateway({
    config,
    logger,
    groupJid: config.whatsapp.groupJid,
    onIncoming: handleIncoming,
    watchdog,
    connect: ({ logger: connectLogger }) => createBaileysSocket({
      authDbPath: config.authDbPath,
      supabasePool,
      logger: connectLogger,
    }),
  });
  runtime.gateway = gateway;

  const app = createApp({
    config,
    inbox,
    offers,
    events,
    eventsService,
    chatMap,
    apiKeysRepo,
    mediaRepo,
    gateway,
    logger,
  });

  const server = app.listen(config.port, config.host, async () => {
    logger.info('servidor ouvindo', {
      host: config.host,
      port: config.port,
      database: config.databasePath,
    });
    dispatcher.start();
    if (config.whatsapp.enabled) {
      try {
        await gateway.start();
        gateway.startWatchdog();
      } catch (err) {
        logger.error('falha ao iniciar WhatsApp (Baileys)', { error: err });
      }
    } else {
      logger.info('Baileys desabilitado (WHATSAPP_ENABLED=false)');
    }
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('encerrando servidor', { signal });
    dispatcher.stop();
    app.closeStreams?.();
    try {
      await gateway.stop();
    } catch (err) {
      logger.warn('erro ao parar gateway', { error: err });
    }
    snapshotLoop?.stop();
    if (snapshotLoop) {
      // Espera um snapshot em andamento e grava o estado final antes de fechar.
      await snapshotLoop.runNow();
    }
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignora
      }
      supabasePool?.end().finally(() => process.exit(0));
      if (!supabasePool) process.exit(0);
    });
    // Força saída se conexões keep-alive segurarem o close.
    setTimeout(() => process.exit(0), 5000).unref();
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandledRejection', { error: reason instanceof Error ? reason : new Error(String(reason)) });
  });
}

main().catch((err) => {
  console.error('falha fatal ao iniciar:', err);
  process.exit(1);
});
