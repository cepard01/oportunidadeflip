/**
 * Store de auth do Baileys no Postgres (Supabase).
 *
 * Cada escrita vai direto para o banco (write-through), então a sessão do
 * WhatsApp sobrevive a restarts/deploys mesmo sem disco persistente no Render.
 */
export function createPgAuthStore(pool) {
  if (!pool) throw new Error('pool é obrigatório');

  return {
    async loadCreds() {
      const res = await pool.query('SELECT value FROM wa_auth_creds WHERE id = $1', ['main']);
      return res.rows[0]?.value ?? null;
    },

    async saveCreds(value) {
      await pool.query(
        `INSERT INTO wa_auth_creds (id, value, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        ['main', value],
      );
    },

    async getKeys(type, ids) {
      if (!ids?.length) return [];
      const res = await pool.query(
        'SELECT id, value FROM wa_auth_keys WHERE type = $1 AND id = ANY($2::text[])',
        [type, ids],
      );
      return res.rows.map((row) => [row.id, row.value]);
    },

    async setKeys(entries) {
      if (!entries?.length) return;
      const types = entries.map((entry) => entry.type);
      const ids = entries.map((entry) => entry.id);
      const values = entries.map((entry) => entry.value);
      // Uma única instrução atômica: apaga os nulos e faz upsert dos demais.
      await pool.query(
        `WITH input AS (
           SELECT * FROM unnest($1::text[], $2::text[], $3::text[]) AS t(type, id, value)
         ), removed AS (
           DELETE FROM wa_auth_keys k USING input i
           WHERE i.value IS NULL AND k.type = i.type AND k.id = i.id
         )
         INSERT INTO wa_auth_keys (type, id, value, updated_at)
         SELECT i.type, i.id, i.value, now() FROM input i WHERE i.value IS NOT NULL
         ON CONFLICT (type, id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [types, ids, values],
      );
    },

    async clearKeys() {
      await pool.query('DELETE FROM wa_auth_keys');
    },

    async *listKeys(type) {
      const res = await pool.query('SELECT id, value FROM wa_auth_keys WHERE type = $1 ORDER BY id', [type]);
      for (const row of res.rows) yield [row.id, row.value];
    },

    async *listIds(type) {
      const res = await pool.query('SELECT id FROM wa_auth_keys WHERE type = $1 ORDER BY id', [type]);
      for (const row of res.rows) yield row.id;
    },
  };
}
