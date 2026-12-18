import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { ensureSupabaseSchema } from '../src/db/supabase.js';
import { createPgAuthStore } from '../src/db/pgAuthStore.js';
import { createPgBlobStore } from '../src/db/pgBlobStore.js';
import { createAuthState } from '../src/baileys/authState.js';
import { openDatabase } from '../src/db/index.js';
import { restoreDatabase, snapshotDatabase } from '../src/db/appState.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Roda o SQL real contra um Postgres (PGlite/WASM) sem precisar de servidor.
let pg;
let pool;

before(async () => {
  pg = new PGlite();
  pool = { query: (sql, params) => pg.query(sql, params) };
  await ensureSupabaseSchema(pool);
});

after(async () => {
  await pg?.close();
});

describe('stores Postgres (Supabase)', () => {
  test('schema é criado de forma idempotente', async () => {
    await ensureSupabaseSchema(pool);
  });

  test('credenciais do Baileys sobrevivem ao ciclo save/load', async () => {
    const store = createPgAuthStore(pool);
    const first = await createAuthState(store);
    first.state.creds.me = { id: '5521979880921:1@s.whatsapp.net', name: 'zip' };
    await first.saveCreds();

    const second = await createAuthState(createPgAuthStore(pool));
    assert.equal(second.state.creds.me.id, '5521979880921:1@s.whatsapp.net');
  });

  test('chaves são gravadas, lidas e removidas', async () => {
    const store = createPgAuthStore(pool);
    const { state } = await createAuthState(store);
    const buffer = Buffer.from('chave-secreta');
    await state.keys.set({ 'pre-key': { 1: { public: buffer }, 2: { public: buffer } } });
    const got = await state.keys.get('pre-key', ['1', '2', '3']);
    assert.equal(got['1'].public.toString(), 'chave-secreta');
    assert.equal(got['3'], undefined);

    await state.keys.set({ 'pre-key': { 1: null } });
    assert.deepEqual(await state.keys.get('pre-key', ['1']), {});
    assert.ok((await state.keys.get('pre-key', ['2']))['2']);

    const ids = [];
    for await (const id of state.keys.listIds('pre-key')) ids.push(id);
    assert.deepEqual(ids, ['2']);

    await state.keys.clear();
    assert.deepEqual(await state.keys.get('pre-key', ['2']), {});
  });

  test('blob store faz round-trip de bytes', async () => {
    const store = createPgBlobStore(pool);
    assert.equal(await store.get('app-db'), null);
    await store.set('app-db', Buffer.from('conteudo'));
    const got = await store.get('app-db');
    assert.equal(Buffer.from(got).toString(), 'conteudo');
    await store.set('app-db', Buffer.from('novo'));
    assert.equal(Buffer.from(await store.get('app-db')).toString(), 'novo');
  });

  test('snapshot/restore do SQLite via Postgres preserva os dados', async () => {
    const store = createPgBlobStore(pool);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oportunidadeflip-pg-'));
    const dbPath = path.join(dir, 'app.db');
    try {
      const db = openDatabase(dbPath);
      db.prepare(
        `INSERT INTO inbox (id, texto, origem, criado_em, status, chat_jid, source_message_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run('1', 'busca monitor', 'grupo', new Date().toISOString(), 'novo', 'grupo@g.us', 'msg-1');
      await snapshotDatabase({ blobStore: store, db });
      db.close();

      fs.rmSync(dbPath);
      assert.equal(await restoreDatabase({ blobStore: store, databasePath: dbPath }), true);
      const reopened = openDatabase(dbPath);
      assert.equal(reopened.prepare('SELECT texto FROM inbox WHERE id = ?').get('1').texto, 'busca monitor');
      reopened.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
