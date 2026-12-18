#!/usr/bin/env node
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { createApiKeysRepo } from '../src/db/apiKeysRepo.js';
import { createSupabasePool, ensureSupabaseSchema } from '../src/db/supabase.js';
import { createPgBlobStore } from '../src/db/pgBlobStore.js';
import { restoreDatabase, snapshotDatabase } from '../src/db/appState.js';

function usage() {
  console.log(`Uso:
  node scripts/api-key.js create [nome]   cria uma chave e imprime o token (uma única vez)
  node scripts/api-key.js list            lista chaves (hashes apenas)
  node scripts/api-key.js revoke <id>     revoga uma chave
`);
}

async function main() {
  const config = loadConfig(process.env);

  const supabasePool = config.supabase.dbUrl
    ? createSupabasePool({ connectionString: config.supabase.dbUrl })
    : null;
  let blobStore = null;
  if (supabasePool) {
    await ensureSupabaseSchema(supabasePool);
    blobStore = createPgBlobStore(supabasePool);
    await restoreDatabase({ blobStore, databasePath: config.databasePath });
  }

  const db = openDatabase(config.databasePath);
  const repo = createApiKeysRepo(db);

  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'create': {
      const name = args.join(' ').trim() || 'muse';
      const { id, key } = repo.create(name);
      console.log('Chave criada (guarde este token; ele não será mostrado novamente):');
      console.log(key);
      console.log(`id: ${id}  nome: ${name}`);
      break;
    }
    case 'list': {
      const rows = repo.list();
      if (rows.length === 0) {
        console.log('nenhuma chave');
        break;
      }
      for (const row of rows) {
        console.log(`${row.id}  ${row.name}  criada=${row.created_at}  usada=${row.last_used_at ?? '-'}  revogada=${row.revoked_at ?? '-'}`);
      }
      break;
    }
    case 'revoke': {
      const id = args[0];
      if (!id) {
        console.error('informe o id da chave');
        process.exit(1);
      }
      const ok = repo.revoke(id);
      console.log(ok ? `chave ${id} revogada` : `chave não encontrada: ${id}`);
      if (!ok) process.exit(1);
      break;
    }
    default:
      usage();
      process.exit(command ? 1 : 0);
  }

  if (blobStore) await snapshotDatabase({ blobStore, db });
  db.close();
  if (supabasePool) await supabasePool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
