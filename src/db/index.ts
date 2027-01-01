import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    // On Netlify (test deployment) the managed database URL is provided as NETLIFY_DB_URL.
    // Elsewhere the existing SQL_* variables are used unchanged.
    const netlifyDbUrl = process.env['NETLIFY_DB_URL'];
    global._postgresPool = new Pool({
      ...(netlifyDbUrl
        ? { connectionString: netlifyDbUrl }
        : {
            host: process.env['SQL_HOST'],
            user: process.env['SQL_USER'],
            password: process.env['SQL_PASSWORD'],
            database: process.env['SQL_DB_NAME'],
          }),
      max: 10,
      connectionTimeoutMillis: 15000,
      // Netlify closes idle outbound connections after 60 s; release ours first.
      idleTimeoutMillis: 30000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
