import { BufferJSON, initAuthCreds } from 'baileys';

/**
 * Monta o auth state do Baileys a partir de um store de baixo nível.
 *
 * O Baileys espera `{ creds, keys }` + `saveCreds()`. O store cuida apenas de
 * persistir strings JSON: assim a mesma lógica serve para Supabase/Postgres e
 * para um store em memória nos testes.
 *
 * @param {object} store
 * @param {() => Promise<string|null>} store.loadCreds
 * @param {(value: string) => Promise<void>} store.saveCreds
 * @param {(type: string, ids: string[]) => Promise<Array<[string, string]>>} store.getKeys
 * @param {(entries: Array<{type: string, id: string, value: string|null}>) => Promise<void>} store.setKeys
 * @param {() => Promise<void>} store.clearKeys
 * @param {(type: string) => AsyncIterable<[string, string]>} store.listKeys
 * @param {(type: string) => AsyncIterable<string>} store.listIds
 * @param {object} [options]
 * @param {object} [options.logger]
 */
export async function createAuthState(store, { logger } = {}) {
  const rawCreds = await store.loadCreds();
  let creds;
  if (rawCreds) {
    try {
      creds = JSON.parse(rawCreds, BufferJSON.reviver);
    } catch (err) {
      logger?.warn?.('credenciais inválidas no store; gerando novas', { error: err?.message ?? err });
      creds = initAuthCreds();
    }
  } else {
    creds = initAuthCreds();
  }

  const state = { creds, keys: null };

  const saveCreds = async () => {
    await store.saveCreds(JSON.stringify(state.creds, BufferJSON.replacer));
  };

  const parse = (id, raw) => {
    try {
      const value = JSON.parse(raw, BufferJSON.reviver);
      return value ?? undefined;
    } catch (err) {
      logger?.warn?.('registro de chave inválido no store', { id, error: err?.message ?? err });
      return undefined;
    }
  };

  state.keys = {
    async get(type, ids) {
      const rows = await store.getKeys(type, ids);
      const out = {};
      for (const [id, raw] of rows) {
        const value = parse(id, raw);
        if (value !== undefined) out[id] = value;
      }
      return out;
    },

    async set(data) {
      const entries = [];
      for (const [type, records] of Object.entries(data ?? {})) {
        for (const [id, value] of Object.entries(records ?? {})) {
          entries.push({
            type,
            id,
            value: value == null ? null : JSON.stringify(value, BufferJSON.replacer),
          });
        }
      }
      if (entries.length) await store.setKeys(entries);
    },

    async clear() {
      await store.clearKeys();
    },

    async *list(type) {
      for await (const [id, raw] of store.listKeys(type)) {
        const value = parse(id, raw);
        if (value !== undefined) yield [id, value];
      }
    },

    async *listIds(type) {
      yield* store.listIds(type);
    },
  };

  return { state, saveCreds };
}
