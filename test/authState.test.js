import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BufferJSON } from 'baileys';
import { createAuthState } from '../src/baileys/authState.js';

/** Store em memória com a mesma interface do store Postgres. */
function memoryStore(initial = {}) {
  const creds = new Map(initial.creds ? [['main', initial.creds]] : []);
  const keys = new Map(initial.keys ?? []);
  return {
    creds,
    keys,
    async loadCreds() {
      return creds.get('main') ?? null;
    },
    async saveCreds(value) {
      creds.set('main', value);
    },
    async getKeys(type, ids) {
      return ids.filter((id) => keys.has(`${type}:${id}`)).map((id) => [id, keys.get(`${type}:${id}`)]);
    },
    async setKeys(entries) {
      for (const { type, id, value } of entries) {
        if (value == null) keys.delete(`${type}:${id}`);
        else keys.set(`${type}:${id}`, value);
      }
    },
    async clearKeys() {
      keys.clear();
    },
    async *listKeys(type) {
      for (const [compound, value] of keys) {
        const [keyType, id] = compound.split(':');
        if (keyType === type) yield [id, value];
      }
    },
    async *listIds(type) {
      for (const compound of keys.keys()) {
        const [keyType, id] = compound.split(':');
        if (keyType === type) yield id;
      }
    },
  };
}

describe('authState do Baileys', () => {
  test('inicia credenciais novas quando o store está vazio', async () => {
    const store = memoryStore();
    const { state } = await createAuthState(store);
    assert.ok(state.creds);
    assert.equal(state.creds.registered, false);
    assert.equal(store.creds.size, 0);
  });

  test('saveCreds grava as credenciais no store', async () => {
    const store = memoryStore();
    const { state, saveCreds } = await createAuthState(store);
    state.creds.me = { id: '5521979880921:1@s.whatsapp.net', name: 'zip' };
    await saveCreds();
    const saved = JSON.parse(store.creds.get('main'), BufferJSON.reviver);
    assert.equal(saved.me.id, '5521979880921:1@s.whatsapp.net');
  });

  test('get/set de chaves preserva Buffers', async () => {
    const store = memoryStore();
    const { state } = await createAuthState(store);
    const buffer = Buffer.from('segredo');
    await state.keys.set({ 'pre-key': { 1: { public: buffer, private: buffer } } });
    const got = await state.keys.get('pre-key', ['1', '2']);
    assert.ok(Buffer.isBuffer(got['1'].public));
    assert.equal(got['1'].public.toString(), 'segredo');
    assert.equal(got['2'], undefined);
  });

  test('set com valor nulo remove a chave', async () => {
    const store = memoryStore();
    const { state } = await createAuthState(store);
    await state.keys.set({ session: { abc: { x: 1 } } });
    await state.keys.set({ session: { abc: null } });
    assert.deepEqual(await state.keys.get('session', ['abc']), {});
  });

  test('list e listIds enumeram as chaves', async () => {
    const store = memoryStore();
    const { state } = await createAuthState(store);
    await state.keys.set({ senderKey: { a: { v: 1 }, b: { v: 2 } } });
    const listed = [];
    for await (const [id, value] of state.keys.list('senderKey')) listed.push([id, value.v]);
    assert.deepEqual(listed.sort(), [['a', 1], ['b', 2]]);
    const ids = [];
    for await (const id of state.keys.listIds('senderKey')) ids.push(id);
    assert.deepEqual(ids.sort(), ['a', 'b']);
  });

  test('clear apaga todas as chaves', async () => {
    const store = memoryStore();
    const { state } = await createAuthState(store);
    await state.keys.set({ session: { abc: { x: 1 } } });
    await state.keys.clear();
    assert.equal(store.keys.size, 0);
  });

  test('credenciais corrompidas no store geram novas', async () => {
    const store = memoryStore({ creds: '{invalido' });
    const { state } = await createAuthState(store);
    assert.equal(state.creds.registered, false);
  });
});
