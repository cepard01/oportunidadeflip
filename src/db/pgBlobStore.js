/**
 * Armazenamento chave → blob no Postgres (Supabase).
 * Usado para persistir o snapshot do SQLite da aplicação no Render Free.
 */
export function createPgBlobStore(pool) {
  if (!pool) throw new Error('pool é obrigatório');

  return {
    async get(key) {
      const res = await pool.query('SELECT data FROM app_state WHERE key = $1', [key]);
      return res.rows[0]?.data ?? null;
    },

    async set(key, data) {
      await pool.query(
        `INSERT INTO app_state (key, data, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [key, data],
      );
    },
  };
}
