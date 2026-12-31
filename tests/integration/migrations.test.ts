import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { integrationEnabled, pgClient, sql } from './helpers.ts';
import { runMigrations } from '../../scripts/migrate.ts';

const DRIZZLE = path.resolve(__dirname, '../../drizzle');

describe.skipIf(!integrationEnabled)('migrations', () => {
  it('upgrades a pre-Release-2 database (created by `drizzle-kit push`) without losing data', async () => {
    const c = pgClient();
    await c.connect();
    try {
      // Simulate the existing production shape: baseline schema, no migration tracking table.
      await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
      await c.query(fs.readFileSync(path.join(DRIZZLE, '0000_baseline.sql'), 'utf8'));
      const [{ id: tenantId }] = (await c.query("INSERT INTO tenants(name, slug) VALUES ('Old Co', 'old-co') RETURNING id")).rows;
      await c.query(
        `INSERT INTO roles(tenant_id, name, slug, is_system, permissions) VALUES
         ($1, 'Workspace Owner', 'owner', true, '["accounts:read","accounts:write"]'),
         ($1, 'Read-Only Observer', 'viewer', true, '["accounts:read"]'),
         ($1, 'Custom', 'custom', false, '["accounts:read"]')`,
        [tenantId]
      );
      const [{ id: accountId }] = (await c.query("INSERT INTO accounts(tenant_id, name) VALUES ($1, 'Legacy Account') RETURNING id", [tenantId])).rows;
      await c.query(
        `INSERT INTO commitments(tenant_id, account_id, promised_by, title, due_date, status)
         VALUES ($1, $2, 'Asha', 'Old promise', '2026-01-01', 'open')`,
        [tenantId, accountId]
      );

      await runMigrations(c, { baselineExisting: true });
      await runMigrations(c, { baselineExisting: true }); // idempotent: second run is a no-op
    } finally {
      await c.end();
    }

    const [commitment] = await sql<{ status: string; source: string }>('SELECT status, source FROM commitments');
    expect(commitment).toEqual({ status: 'open', source: 'manual' });
    const roles = await sql<{ slug: string; permissions: string[] }>('SELECT slug, permissions FROM roles ORDER BY slug');
    const bySlug = Object.fromEntries(roles.map((r) => [r.slug, r.permissions]));
    expect(bySlug['owner']).toEqual(expect.arrayContaining(['contacts:write', 'interactions:write', 'workspace:manage']));
    expect(bySlug['viewer']).toEqual(['accounts:read']);
    expect(bySlug['custom']).toEqual(['accounts:read']);
    const applied = (await sql<{ name: string }>('SELECT name FROM _mymark_migrations ORDER BY name')).map((r) => r.name);
    expect(applied).toEqual(['0000_baseline.sql', '0001_customer360_release2.sql', '0002_workspace_invitations.sql', '0003_erp_link_uniqueness.sql']);
    const [{ inv }] = await sql<{ inv: boolean }>("SELECT to_regclass('public.workspace_invitations') IS NOT NULL AS inv");
    expect(inv).toBe(true);
    const [{ exists }] = await sql<{ exists: boolean }>("SELECT to_regclass('public.contact_relationships') IS NOT NULL AS exists");
    expect(exists).toBe(true);
  });

  it('the 0001 migration itself can be re-run safely', async () => {
    const c = pgClient();
    await c.connect();
    try {
      await c.query(fs.readFileSync(path.join(DRIZZLE, '0001_customer360_release2.sql'), 'utf8'));
    } finally {
      await c.end();
    }
    const roles = await sql<{ permissions: string[] }>("SELECT permissions FROM roles WHERE slug = 'owner'");
    const perms = roles[0].permissions;
    expect(new Set(perms).size).toBe(perms.length); // no duplicate permissions after re-run
  });
});
