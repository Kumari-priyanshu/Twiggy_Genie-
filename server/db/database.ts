import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import { fileURLToPath } from 'node:url'; 
import { DATA_DIR, DB_PATH } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let dbInstance: Database | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  ensureDataDir();

  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    dbInstance = new SQL.Database(fileBuffer);
  } else {
    dbInstance = new SQL.Database();
  }

  dbInstance.run('PRAGMA foreign_keys = ON;');
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  dbInstance.exec(schemaSql);
  persistDbNow();
  return dbInstance;
}

export function persistDbNow() {
  if (!dbInstance) return;
  ensureDataDir();
  const data = dbInstance.export();
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, DB_PATH);
}

export function schedulePersist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistDbNow();
  }, 50);
}

export function dbAll<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] {
  if (!dbInstance) throw new Error('Database not initialized. Call getDb() first.');
  const stmt = dbInstance.prepare(sql);
  try {
    stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

export function dbGet<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T | undefined {
  const rows = dbAll<T>(sql, params);
  return rows[0];
}

export function dbRun(sql: string, params: SqlValue[] = []): void {
  if (!dbInstance) throw new Error('Database not initialized. Call getDb() first.');
  const stmt = dbInstance.prepare(sql);
  try {
    stmt.run(params);
  } finally {
    stmt.free();
  }
  schedulePersist();
}

export function dbExec(sql: string): void {
  if (!dbInstance) throw new Error('Database not initialized. Call getDb() first.');
  dbInstance.exec(sql);
  schedulePersist();
}
