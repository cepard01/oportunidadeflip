import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Preserva o SQLite da aplicação num store remoto (Supabase) para sobreviver a
 * restarts no Render Free, que não tem disco persistente.
 *
 * Estratégia: ao subir, restaura o último snapshot; enquanto roda, gera
 * snapshots consistentes (`VACUUM INTO`) de tempos em tempos e no shutdown.
 * Como o processo é único, o snapshot mais recente é sempre o bom.
 */

export const APP_DB_KEY = 'app-db';

/**
 * Restaura o banco para `databasePath` se ainda não existir localmente e houver
 * snapshot remoto. Retorna true quando restaurou.
 */
export async function restoreDatabase({ blobStore, databasePath, key = APP_DB_KEY, logger } = {}) {
  if (!blobStore || !databasePath || databasePath === ':memory:') return false;
  if (fs.existsSync(databasePath)) {
    logger?.debug?.('banco local já existe; snapshot remoto ignorado', { databasePath });
    return false;
  }
  const data = await blobStore.get(key);
  if (!data || !data.length) {
    logger?.info?.('nenhum snapshot remoto; iniciando banco novo', { key });
    return false;
  }
  fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  const tmp = `${databasePath}.restore-${process.pid}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, databasePath);
  logger?.info?.('banco restaurado do snapshot remoto', { databasePath, bytes: data.length });
  return true;
}

/**
 * Gera um snapshot consistente do banco aberto e envia ao store remoto.
 */
export async function snapshotDatabase({ blobStore, db, key = APP_DB_KEY, logger } = {}) {
  if (!blobStore || !db) return false;
  const tmp = path.join(os.tmpdir(), `oportunidadeflip-${process.pid}-${Date.now()}.db`);
  try {
    // VACUUM INTO grava uma cópia consistente mesmo com WAL em uso.
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const data = fs.readFileSync(tmp);
    await blobStore.set(key, data);
    logger?.debug?.('snapshot do banco enviado', { key, bytes: data.length });
    return true;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Agenda snapshots periódicos. Retorna { stop, runNow }.
 */
export function startSnapshotLoop({ blobStore, getDb, intervalMs = 30_000, key = APP_DB_KEY, logger } = {}) {
  let running = null;
  function runNow() {
    if (running) return running;
    running = snapshotDatabase({ blobStore, db: getDb(), key, logger })
      .catch((err) => {
        logger?.warn?.('falha ao gerar snapshot do banco', { error: err?.message ?? err });
        return false;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }
  const timer = setInterval(runNow, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer), runNow };
}
