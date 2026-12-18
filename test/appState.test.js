import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { openDatabase } from '../src/db/index.js';
import { restoreDatabase, snapshotDatabase, startSnapshotLoop } from '../src/db/appState.js';

function memoryBlobStore() {
  const data = new Map();
  return {
    data,
    async get(key) {
      return data.get(key) ?? null;
    },
    async set(key, value) {
      data.set(key, value);
    },
  };
}

const dirs = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oportunidadeflip-test-'));
  dirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('persistência do banco da aplicação', () => {
  test('snapshot e restore preservam os dados', async () => {
    const store = memoryBlobStore();
    const dbPath = path.join(tempDir(), 'app.db');

    const db = openDatabase(dbPath);
    db.prepare(
      `INSERT INTO inbox (id, texto, origem, criado_em, status, chat_jid, source_message_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('1', 'busca monitor', 'grupo', new Date().toISOString(), 'novo', 'grupo@g.us', 'msg-1');
    await snapshotDatabase({ blobStore: store, db });
    db.close();

    fs.rmSync(dbPath);
    const restored = await restoreDatabase({ blobStore: store, databasePath: dbPath });
    assert.equal(restored, true);

    const reopened = openDatabase(dbPath);
    const row = reopened.prepare('SELECT texto FROM inbox WHERE id = ?').get('1');
    assert.equal(row.texto, 'busca monitor');
    reopened.close();
  });

  test('restore não sobrescreve banco local existente', async () => {
    const store = memoryBlobStore();
    const dbPath = path.join(tempDir(), 'app.db');
    fs.writeFileSync(dbPath, Buffer.from('local'));
    await store.set('app-db', Buffer.from('remoto'));
    assert.equal(await restoreDatabase({ blobStore: store, databasePath: dbPath }), false);
    assert.equal(fs.readFileSync(dbPath).toString(), 'local');
  });

  test('restore sem snapshot remoto não cria banco', async () => {
    const store = memoryBlobStore();
    const dbPath = path.join(tempDir(), 'app.db');
    assert.equal(await restoreDatabase({ blobStore: store, databasePath: dbPath }), false);
    assert.equal(fs.existsSync(dbPath), false);
  });

  test('loop de snapshot envia o estado atual', async () => {
    const store = memoryBlobStore();
    const dbPath = path.join(tempDir(), 'app.db');
    const db = openDatabase(dbPath);
    const loop = startSnapshotLoop({ blobStore: store, getDb: () => db, intervalMs: 60_000 });
    await loop.runNow();
    loop.stop();
    assert.ok(store.data.get('app-db')?.length > 0);
    db.close();
  });
});
