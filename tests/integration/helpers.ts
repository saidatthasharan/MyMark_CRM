/**
 * Integration test harness. Runs only when MYMARK_INTEGRATION_DB=1 (set by scripts/test-db.sh,
 * which starts a throwaway PostgreSQL). Firebase token verification is replaced by a test double:
 * a bearer token "test:<uid>" authenticates as <uid>.
 */
import { vi } from 'vitest';

vi.mock('../../src/lib/firebase-admin.ts', () => ({
  adminAuth: {
    // Token formats: "test:<uid>" (verified <uid>@example.test),
    // optionally followed by ";email=<address>", ";unverified", ";revoked" or ";disabled".
    // ";revoked" and ";disabled" behave like Firebase with checkRevoked = true (audit finding C-04).
    verifyIdToken: async (token: string, checkRevoked?: boolean) => {
      if (!token.startsWith('test:')) throw new Error('invalid test token');
      const [uid, ...opts] = token.slice('test:'.length).split(';');
      if (checkRevoked && opts.includes('revoked')) throw Object.assign(new Error('revoked'), { code: 'auth/id-token-revoked' });
      if (checkRevoked && opts.includes('disabled')) throw Object.assign(new Error('disabled'), { code: 'auth/user-disabled' });
      const emailOpt = opts.find((o) => o.startsWith('email='));
      return {
        uid,
        email: emailOpt ? emailOpt.slice('email='.length) : `${uid}@example.test`,
        email_verified: !opts.includes('unverified'),
        name: uid,
      };
    },
  },
}));

import express from 'express';
import pg from 'pg';
import request from 'supertest';
import { runMigrations } from '../../scripts/migrate.ts';

export const integrationEnabled = process.env['MYMARK_INTEGRATION_DB'] === '1';

export function pgClient() {
  return new pg.Client({
    host: process.env['SQL_HOST'],
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
  });
}

/** Drops everything in the throwaway database and applies all committed migrations. */
export async function resetDatabase() {
  const c = pgClient();
  await c.connect();
  try {
    await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(c);
  } finally {
    await c.end();
  }
}

export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) {
  const c = pgClient();
  await c.connect();
  try {
    return (await c.query<T>(text, params)).rows;
  } finally {
    await c.end();
  }
}

export async function buildApp() {
  const { crmRouter } = await import('../../src/server/crmRoutes.ts');
  const app = express();
  app.use(express.json());
  app.use('/api/v1', crmRouter);
  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;

export function as(app: App, uid: string) {
  const auth = { Authorization: `Bearer test:${uid}` };
  return {
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body ?? {}),
    patch: (url: string, body?: object) => request(app).patch(url).set(auth).send(body ?? {}),
    delete: (url: string) => request(app).delete(url).set(auth),
  };
}

/** Creates a workspace (with sample data) owned by `uid` via the real onboarding API. */
export async function onboard(app: App, uid: string, organisationName: string) {
  const res = await as(app, uid).post('/api/v1/onboarding', {
    organisationName,
    industry: 'Manufacturing',
    commercialMode: 'standalone',
    uxMode: 'smb',
    currency: 'INR',
    seedSampleData: true,
  });
  if (res.status !== 201) throw new Error(`onboarding failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.tenant.id as number;
}

/** Adds `uid` to an existing tenant with the given system role (no invite flow exists yet — R1.4). */
export async function addMember(app: App, uid: string, tenantId: number, roleSlug: string) {
  await as(app, uid).get('/api/v1/bootstrap'); // creates the user row
  await sql(
    `UPDATE users SET tenant_id = $1, role_id = (SELECT id FROM roles WHERE tenant_id = $1 AND slug = $2) WHERE uid = $3`,
    [tenantId, roleSlug, uid]
  );
  const [u] = await sql<{ id: number }>('SELECT id FROM users WHERE uid = $1', [uid]);
  return u.id;
}
