import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createSilentLogger } from '../src/logger.js';
import { openDatabase } from '../src/db/index.js';
import { createInboxRepo } from '../src/db/inboxRepo.js';
import { createOffersRepo } from '../src/db/offersRepo.js';
import { createEventsRepo } from '../src/db/eventsRepo.js';
import { createApiKeysRepo } from '../src/db/apiKeysRepo.js';
import { createChatMap } from '../src/db/chatMap.js';
import { createEventService } from '../src/worker/events.js';
import { createBaileysGateway } from '../src/baileys/waGateway.js';
import { createMessageHandler } from '../src/worker/handler.js';
import { fakeConnectFactory } from './helpers/fakeSocket.js';

const GROUP = '120363415959856970@g.us';
const OWNER = '5521990942808@s.whatsapp.net';
const API_KEY = 'muse-secret';

function setup(env = {}) {
  const config = loadConfig({
    WHATSAPP_GROUP_JID: GROUP,
    MCP_API_KEY: API_KEY,
    WEBHOOK_TOKEN: 'webhook-secret',
    ...env,
  });
  const db = openDatabase(':memory:');
  const inbox = createInboxRepo(db);
  const offers = createOffersRepo(db);
  const events = createEventsRepo(db);
  const apiKeysRepo = createApiKeysRepo(db);
  const chatMap = createChatMap(db);
  const eventsService = createEventService({ events, offers, inbox });
  const { connect, sockets } = fakeConnectFactory();
  let gateway;
  const handler = createMessageHandler({
    gateway: { sendText: (...args) => gateway.sendText(...args) },
    inbox,
    events,
    chatMap,
    logger: createSilentLogger(),
    groupJid: config.whatsapp.groupJid,
    ownerJid: config.whatsapp.ownerJid,
    mention: config.whatsapp.mention,
    ackText: config.whatsapp.ackText,
    mentionsProbe: () => gateway.identity(),
  });
  gateway = createBaileysGateway({
    connect,
    config,
    logger: createSilentLogger(),
    groupJid: config.whatsapp.groupJid,
    onIncoming: handler,
    reconnectDelayMs: 50,
  });
  const app = createApp({
    config,
    inbox,
    offers,
    events,
    eventsService,
    chatMap,
    apiKeysRepo,
    gateway,
    logger: createSilentLogger(),
  });
  return { config, inbox, offers, events, chatMap, gateway, sockets, app, db };
}

function emitMessage(sock, raw) {
  sock.ev.emit('messages.upsert', { type: 'notify', messages: [raw] });
  return new Promise((r) => setTimeout(r, 20));
}

const incoming = (id, text, extra = {}) => ({
  key: { remoteJid: GROUP, participant: '141407738134630@lid', id, fromMe: false },
  pushName: 'pedro',
  messageTimestamp: 1766000000,
  message: { extendedTextMessage: { text, contextInfo: { mentionedJid: [] } } },
  ...extra,
});

const auth = (req) => req.set('Authorization', `Bearer ${API_KEY}`);

describe('fluxo end-to-end (socket Baileys falso)', () => {
  test('conecta, detecta @zip, enfileira, responde "buscando"; Muse consulta e responde', async () => {
    const { gateway, sockets, app, events } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });
    await new Promise((r) => setTimeout(r, 10));

    await emitMessage(sock, incoming('M1', '@zip busque placas de video rtx 2060 em todo rio de janeiro'));

    assert.equal(sock.sent.length, 1);
    assert.deepEqual(sock.sent[0], { jid: GROUP, content: { text: 'buscando' } });

    // Evento de pedido disponível para o Muse.
    const stream = await auth(request(app).get('/api/events?after=0'));
    assert.equal(stream.status, 200);
    const pedidoEvent = stream.body.events.find((e) => e.type === 'pedido');
    assert.equal(pedidoEvent.data.texto, 'busque placas de video rtx 2060 em todo rio de janeiro');

    // Muse consulta a fila
    const next = await auth(request(app).get('/api/pedidos/next'));
    assert.equal(next.status, 200);
    assert.equal(next.body.item.texto, 'busque placas de video rtx 2060 em todo rio de janeiro');
    assert.equal(next.body.item.status, 'novo');
    assert.equal(next.body.item.chat_jid, undefined, 'API pública não expõe o chat');

    // claim
    const claim = await auth(request(app).post(`/api/pedidos/${next.body.item.id}/claim`));
    assert.equal(claim.status, 200);
    assert.equal(claim.body.item.status, 'processando');

    // responder -> envia ao grupo de origem
    const done = await auth(request(app).post(`/api/pedidos/${next.body.item.id}/responder`))
      .send({ resposta: 'Achei 3 anúncios: ...' });
    assert.equal(done.status, 200);
    assert.equal(done.body.item.status, 'respondido');
    assert.equal(sock.sent[1].content.text, 'Achei 3 anúncios: ...');
    assert.equal(sock.sent[1].jid, GROUP);
    assert.equal(events.latestSeq() >= 2, true);

    await gateway.stop();
  });

  test('deduplicação: mesma mensagem (id) não cria dois itens nem dois acks', async () => {
    const { gateway, sockets, inbox } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    await emitMessage(sock, incoming('DUP', '@zip monitor 144hz'));
    await emitMessage(sock, incoming('DUP', '@zip monitor 144hz'));

    assert.equal(inbox.counts().total, 1);
    assert.equal(sock.sent.length, 1);
    await gateway.stop();
  });

  test('ignora mensagens do próprio bot, edições, outros grupos e sem menção', async () => {
    const { gateway, sockets, inbox } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    await emitMessage(sock, incoming('X1', '@zip a', { key: { remoteJid: GROUP, id: 'X1', fromMe: true } }));
    await emitMessage(sock, incoming('X2', 'sem mencao'));
    await emitMessage(sock, incoming('X3', '@zip outra', { key: { remoteJid: '111@g.us', id: 'X3', fromMe: false } }));
    await emitMessage(sock, { ...incoming('X4', 'editado'), message: { protocolMessage: { type: 14 } } });
    await emitMessage(sock, { ...incoming('X4', 'editado'), message: { protocolMessage: { type: 14, editedMessage: { conversation: '@zip x' } } } });

    assert.equal(inbox.counts().total, 0);
    assert.equal(sock.sent.length, 0);
    await gateway.stop();
  });

  test('menção via mentionedJid (texto @Zip) e via @<número do bot>', async () => {
    const { gateway, sockets, inbox } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    await emitMessage(sock, incoming('N1', '@Zip rtx 2060', {
      message: { extendedTextMessage: { text: '@Zip rtx 2060', contextInfo: { mentionedJid: ['5521979880921@s.whatsapp.net'] } } },
    }));
    await emitMessage(sock, incoming('N2', '@5521979880921 preço placa'));

    const items = inbox.list({ status: 'novo' });
    assert.equal(items.length, 2);
    assert.equal(items[0].texto, 'rtx 2060');
    assert.equal(items[1].texto, 'preço placa');
    assert.equal(sock.sent.length, 2);
    assert.ok(sock.sent.every((s) => s.content.text === 'buscando'));
    await gateway.stop();
  });

  test('menção vazia: não enfileira, pergunta o pedido', async () => {
    const { gateway, sockets, inbox } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    await emitMessage(sock, incoming('E1', '@zip'));
    assert.equal(inbox.counts().total, 0);
    assert.equal(sock.sent.length, 1);
    assert.match(sock.sent[0].content.text, /<pedido>/);
    await gateway.stop();
  });

  test('privado só funciona para o número do dono; ack e resposta vão para o privado', async () => {
    const { gateway, sockets, inbox, app } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    const fromOwner = (id, text, jid = OWNER) => ({
      key: { remoteJid: jid, id, fromMe: false },
      pushName: 'dono',
      messageTimestamp: 1766000000,
      message: { extendedTextMessage: { text, contextInfo: { mentionedJid: [] } } },
    });

    // Estranho no privado: ignorado.
    await emitMessage(sock, fromOwner('P0', 'oi', '5521000000000@s.whatsapp.net'));
    assert.equal(inbox.counts().total, 0);
    assert.equal(sock.sent.length, 0);

    // Dono no privado, sem menção.
    await emitMessage(sock, fromOwner('P1', 'quero um monitor 144hz'));
    assert.equal(inbox.counts().total, 1);
    assert.equal(sock.sent[0].jid, OWNER);
    assert.equal(sock.sent[0].content.text, 'buscando');

    const item = inbox.list({ status: 'novo' })[0];
    assert.equal(item.origem, 'privado');
    assert.equal(item.texto, 'quero um monitor 144hz');

    const done = await auth(request(app).post(`/api/pedidos/${item.id}/responder`))
      .send({ ofertas: [{ titulo: 'Monitor 144hz', preco: 'R$ 900', fonte: 'olx', link: 'https://olx.example/1' }] });
    assert.equal(done.status, 200);
    assert.equal(sock.sent.at(-1).jid, OWNER);
    assert.match(sock.sent.at(-1).content.text, /Monitor 144hz/);

    await gateway.stop();
  });

  test('API exige chave; webhook cepo (legado) envia ao grupo', async () => {
    const { gateway, sockets, app } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    const noAuth = await request(app).get('/api/pedidos');
    assert.equal(noAuth.status, 401);

    const badAuth = await request(app).get('/api/pedidos').set('Authorization', 'Bearer errado');
    assert.equal(badAuth.status, 401);

    const webhookNoToken = await request(app).post('/webhook/cepo').send({ mensagem: 'oi' });
    assert.equal(webhookNoToken.status, 401);

    const webhookMissing = await request(app)
      .post('/webhook/cepo')
      .set('Authorization', 'Bearer webhook-secret')
      .send({});
    assert.equal(webhookMissing.status, 400);

    const ok = await request(app)
      .post('/webhook/cepo')
      .set('Authorization', 'Bearer webhook-secret')
      .send({ mensagem: 'olá grupo' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);
    assert.deepEqual(sock.sent.at(-1), { jid: GROUP, content: { text: 'olá grupo' } });
    await gateway.stop();
  });

  test('responder persiste resposta mesmo se o envio falhar (502)', async () => {
    const { gateway, sockets, app, inbox } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    await emitMessage(sock, incoming('F1', '@zip algo'));
    const item = inbox.list({ status: 'novo' })[0];
    sock.sendMessage = async () => { throw new Error('timeout ao enviar'); };

    const res = await auth(request(app).post(`/api/pedidos/${item.id}/responder`)).send({ resposta: 'resultado' });
    assert.equal(res.status, 502);
    assert.equal(res.body.item.resposta, 'resultado');
    assert.equal(inbox.get(item.id).status, 'respondido');
    await gateway.stop();
  });

  test('oferta avulsa é enviada ao grupo e nunca a um destino escolhido pelo Muse', async () => {
    const { gateway, sockets, app } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    const res = await auth(request(app).post('/api/ofertas')).send({
      titulo: 'RTX 2060',
      preco: 'R$ 800',
      fonte: 'facebook',
      link: 'https://facebook.example/item/1',
      chatJid: '5521000000000@s.whatsapp.net',
      chat_id: 'chat_qualquer',
    });
    assert.equal(res.status, 200);
    assert.equal(sock.sent.at(-1).jid, GROUP);
    assert.doesNotMatch(sock.sent.at(-1).content.text, /chat_/);

    const invalid = await auth(request(app).post('/api/ofertas')).send({ titulo: 'x', fonte: 'mercadolivre' });
    assert.equal(invalid.status, 400);
    await gateway.stop();
  });

  test('MCP: initialize, tools/list e tools/call de eventos', async () => {
    const { gateway, sockets, app } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });
    await emitMessage(sock, incoming('MCP1', '@zip buscar algo'));

    const init = await auth(request(app).post('/mcp')).send({
      jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test' } },
    });
    assert.equal(init.status, 200);
    assert.equal(init.body.result.serverInfo.name, 'oportunidadeflip');
    assert.ok(init.body.result.capabilities.resources.subscribe);

    const tools = await auth(request(app).post('/mcp')).send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(tools.status, 200);
    const names = tools.body.result.tools.map((t) => t.name);
    assert.ok(names.includes('listar_eventos'));
    assert.ok(names.includes('responder_pedido'));

    const call = await auth(request(app).post('/mcp')).send({
      jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'listar_eventos', arguments: { after: 0 } },
    });
    assert.equal(call.status, 200);
    const payload = call.body.result.structuredContent;
    assert.equal(payload.eventos[0].type, 'pedido');
    assert.equal(JSON.stringify(payload).includes(GROUP), false);
    assert.equal(JSON.stringify(payload).includes('5521990942808'), false);

    const unauth = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 4, method: 'ping' });
    assert.equal(unauth.status, 401);
    await gateway.stop();
  });

  test('health responde ok sem expor detalhes internos', async () => {
    const { app } = setup();
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.whatsapp, undefined);
    assert.equal(res.body.inbox, undefined);
  });

  test('comandos / funcionam no grupo e no privado do dono', async () => {
    const { gateway, sockets } = setup();
    await gateway.start();
    const sock = sockets[0];
    sock.ev.emit('connection.update', { connection: 'open' });

    // Grupo: /calc sem menção.
    await emitMessage(sock, incoming('CMD1', '/calc (2 + 3) * 4'));
    assert.equal(sock.sent.at(-1).jid, GROUP);
    assert.match(sock.sent.at(-1).content.text, /20/);

    // Grupo: /ajuda lista utilidades.
    await emitMessage(sock, incoming('CMD2', '/ajuda'));
    assert.match(sock.sent.at(-1).content.text, /\/calc/);
    assert.match(sock.sent.at(-1).content.text, /\/dado/);

    // Grupo: comando de dono é ignorado.
    const before = sock.sent.length;
    await emitMessage(sock, incoming('CMD3', '/status'));
    assert.equal(sock.sent.length, before);

    // Privado do dono: /status responde.
    await emitMessage(sock, {
      key: { remoteJid: OWNER, id: 'CMD4', fromMe: false },
      pushName: 'dono',
      messageTimestamp: 1766000000,
      message: { extendedTextMessage: { text: '/status', contextInfo: { mentionedJid: [] } } },
    });
    assert.equal(sock.sent.at(-1).jid, OWNER);
    assert.match(sock.sent.at(-1).content.text, /Status/);

    // Privado do dono: /senha 12.
    await emitMessage(sock, {
      key: { remoteJid: OWNER, id: 'CMD5', fromMe: false },
      pushName: 'dono',
      messageTimestamp: 1766000000,
      message: { extendedTextMessage: { text: '/senha 12', contextInfo: { mentionedJid: [] } } },
    });
    assert.match(sock.sent.at(-1).content.text, /🔑 .{12}$/);

    await gateway.stop();
  });

  test('reconecta após queda e reenvia connection.update', async () => {
    const { gateway, sockets } = setup();
    await gateway.start();
    sockets[0].ev.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: Object.assign(new Error('timeout'), { output: { statusCode: 408 } }) },
    });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(sockets.length, 2);
    await gateway.stop();
  });

  test('restart() derruba o socket atual e abre outro', async () => {
    const { gateway, sockets } = setup();
    await gateway.start();
    sockets[0].ev.emit('connection.update', { connection: 'open' });
    await new Promise((r) => setTimeout(r, 10));
    await gateway.restart();
    assert.equal(sockets.length, 2);
    assert.equal(sockets[0].ended, true);
    assert.equal(gateway.status().reconnects >= 1, true);
    await gateway.stop();
  });

  test('logout (401) não reconecta (estado fatal)', async () => {
    const { gateway, sockets } = setup();
    await gateway.start();
    sockets[0].ev.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: Object.assign(new Error('logged out'), { output: { statusCode: 401 } }) },
    });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(sockets.length, 1);
    assert.equal(gateway.status().state, 'fatal');
    await gateway.stop();
  });
});
