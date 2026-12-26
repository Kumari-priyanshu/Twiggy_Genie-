import { closeDb, getDb } from './database.js';

getDb()
  .then(async () => {
    console.log('[Migrate] PostgreSQL schema applied.');
    await closeDb();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[Migrate] Failed:', err);
    await closeDb().catch(() => {});
    process.exit(1);
  });
