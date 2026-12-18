// First-party visitor analytics schema (lazy creation, same memoized-promise
// pattern as ensureProductsSchema in src/utils/products.js).
// Privacy: rows hold only an anonymous session-id HASH, page path, optional
// product id/title/price, and referrer HOST. No IP, no email, no name, no PII.
let schemaReadyPromise;

export function ensureAnalyticsSchema(pool) {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS analytics_events (
          id SERIAL PRIMARY KEY,
          event_type TEXT NOT NULL,
          session_hash TEXT NOT NULL,
          path TEXT,
          product_id TEXT,
          product_title TEXT,
          price NUMERIC,
          referrer_host TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_analytics_events_created ON analytics_events(created_at DESC)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_analytics_events_type_created ON analytics_events(event_type, created_at DESC)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_analytics_events_product ON analytics_events(product_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS idx_analytics_events_session ON analytics_events(session_hash)`);
    })().catch((err) => {
      // Let the next request retry instead of caching a failure forever.
      schemaReadyPromise = undefined;
      throw err;
    });
  }
  return schemaReadyPromise;
}
