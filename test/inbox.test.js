import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/index.js';
import { createInboxRepo } from '../src/db/inboxRepo.js';

function setup() {
  const db = openDatabase(':memory:');
  const inbox = createInboxRepo(db);
  return { db, inbox };
}

const base = {
  texto: 'busque placas de video rtx 2060',
  origem: 'whatsapp:grupo',
  chatJid: '120363415959856970@g.us',
  sourceMessageId: 'MSG1',
  remetente: 'João',
  remetenteId: '123',
};

describe('inboxRepo', () => {
  test('enqueue cria item novo com contrato painel_inbox', () => {
    const { inbox } = setup();
    const { created, item } = inbox.enqueue(base);
    assert.equal(created, true);
    assert.equal(item.status, 'novo');
    assert.equal(item.texto, base.texto);
    assert.equal(item.origem, base.origem);
    assert.equal(item.resposta, '');
    assert.ok(item.id);
    assert.ok(item.criado_em);
  });

  test('enqueue é idempotente por (chat, mensagem)', () => {
    const { inbox } = setup();
    const first = inbox.enqueue(base);
    const second = inbox.enqueue(base);
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.item.id, first.item.id);
    assert.equal(inbox.counts().total, 1);
  });

  test('claim só funciona de novo -> processando', () => {
    const { inbox } = setup();
    const { item } = inbox.enqueue(base);
    assert.equal(inbox.claim(item.id), true);
    assert.equal(inbox.get(item.id).status, 'processando');
    assert.equal(inbox.claim(item.id), false);
  });

  test('complete registra resposta e status respondido', () => {
    const { inbox } = setup();
    const { item } = inbox.enqueue(base);
    inbox.claim(item.id);
    const done = inbox.complete(item.id, 'Achei 3 anúncios');
    assert.equal(done.status, 'respondido');
    assert.equal(done.resposta, 'Achei 3 anúncios');
    assert.ok(done.respondido_em);
  });

  test('fail com requeue volta para novo', () => {
    const { inbox } = setup();
    const { item } = inbox.enqueue(base);
    inbox.claim(item.id);
    const failed = inbox.fail(item.id, 'timeout', { requeue: true });
    assert.equal(failed.status, 'novo');
    const erro = inbox.fail(item.id, 'deu ruim');
    assert.equal(erro.status, 'erro');
    assert.equal(erro.erro, 'deu ruim');
  });

  test('list filtra por status e ordena por criação', () => {
    const { inbox } = setup();
    inbox.enqueue({ ...base, sourceMessageId: 'A' });
    inbox.enqueue({ ...base, sourceMessageId: 'B' });
    const { item } = inbox.enqueue({ ...base, sourceMessageId: 'C' });
    inbox.claim(item.id);
    assert.equal(inbox.list({ status: 'novo' }).length, 2);
    assert.equal(inbox.list({ status: 'processando' }).length, 1);
    assert.equal(inbox.list({ limit: 1 }).length, 1);
  });

  test('requeueProcessing reseta itens presos', () => {
    const { inbox } = setup();
    const { item } = inbox.enqueue(base);
    inbox.claim(item.id);
    assert.equal(inbox.requeueProcessing(), 1);
    assert.equal(inbox.get(item.id).status, 'novo');
  });

  test('markAck registra envio do ack uma vez', () => {
    const { inbox } = setup();
    const { item } = inbox.enqueue(base);
    assert.equal(item.ack_enviado_em, undefined);
    inbox.markAck(item.id);
    assert.ok(inbox.getDetailed(item.id).ack_enviado_em);
  });
});
