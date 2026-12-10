/**
 * Applies SQL files in ./drizzle in filename order and records them in `_mymark_migrations`.
 *
 * Usage:
 *   npm run db:migrate                          # new or already-tracked database
 *   npm run db:migrate -- --baseline-existing   # existing DB created with `drizzle-kit push`:
 *                                               # marks 0000_baseline as applied without running it
 *
 * Env (names only): SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, SQL_ADMIN_PASSWORD (falls back to SQL_USER/SQL_PASSWORD).
 * See docs/architecture/0003-committed-sql-migrations.md.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(here, '..', 'drizzle');
const BASELINE = '0000_baseline.sql';

export async function runMigrations(client: pg.Client, opts: { baselineExisting?: boolean; log?: (m: string) => void } = {}) {
  const log = opts.log ?? (() => {});
  await client.query(
    `CREATE TABLE IF NOT EXISTS "_mymark_migrations" (name text PRIMARY KEY, applied_at timestamp NOT NULL DEFAULT now())`
  );
  const applied = new Set(
    (await client.query<{ name: string }>('SELECT name FROM "_mymark_migrations"')).rows.map((r) => r.name)
  );
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    if (file === BASELINE && opts.baselineExisting) {
      await client.query('INSERT INTO "_mymark_migrations"(name) VALUES ($1)', [file]);
      log(`marked ${file} as applied (existing database)`);
      continue;
    }
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    log(`applying ${file}`);
    await client.query(sqlText);
    await client.query('INSERT INTO "_mymark_migrations"(name) VALUES ($1)', [file]);
  }
}

async function main() {
  const host = process.env['SQL_HOST'];
  const database = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_ADMIN_USER'] || process.env['SQL_USER'];
  const password = process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD'];
  if (!host || !database || !user) {
    console.error('Missing SQL_HOST, SQL_DB_NAME or SQL_ADMIN_USER/SQL_USER.');
    process.exit(1);
  }
  const client = new pg.Client({ host, database, user, password });
  await client.connect();
  try {
    await runMigrations(client, {
      baselineExisting: process.argv.includes('--baseline-existing'),
      log: (m) => console.log(`[migrate] ${m}`),
    });
    console.log('[migrate] done');
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[migrate] failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
