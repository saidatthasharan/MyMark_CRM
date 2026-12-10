import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { integrationEnabled, pgClient, sql } from './helpers.ts';
import { runMigrations } from '../../scripts/migrate.ts';

const DRIZZLE = path.resolve(__dirname, '../../drizzle');

describe.skipIf(!integrationEnabled)('versioned migrations', () => {
  it('upgrades an existing database (created by `drizzle-kit push`) without losing data', async () => {
    const c = pgClient();
    await c.connect();
    try {
      // Simulate the current deployed shape: baseline schema, no migration tracking table.
      await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
      await c.query(fs.readFileSync(path.join(DRIZZLE, '0000_baseline.sql'), 'utf8'));
      const [{ id: tenantId }] = (await c.query("INSERT INTO tenants(name, slug) VALUES ('Old Co', 'old-co') RETURNING id")).rows;
      await c.query(
        `INSERT INTO roles(tenant_id, name, slug, is_system, permissions) VALUES
         ($1, 'Workspace Owner', 'owner', true, '["accounts:read","accounts:write"]'),
         ($1, 'Account Executive', 'rep', true, '["accounts:read","accounts:write"]'),
         ($1, 'Read-Only Observer', 'viewer', true, '["accounts:read"]'),
         ($1, 'Custom', 'custom', false, '["accounts:read"]')`,
        [tenantId]
      );
      await c.query("INSERT INTO accounts(tenant_id, name) VALUES ($1, 'Legacy Account')", [tenantId]);

      await runMigrations(c, { baselineExisting: true });
      await runMigrations(c, { baselineExisting: true }); // second run is a no-op
    } finally {
      await c.end();
    }

    const [{ count }] = await sql<{ count: string }>('SELECT count(*) FROM accounts');
    expect(count).toBe('1');
    const roles = await sql<{ slug: string; permissions: string[] }>('SELECT slug, permissions FROM roles');
    const bySlug = Object.fromEntries(roles.map((r) => [r.slug, r.permissions]));
    expect(bySlug['owner']).toEqual(expect.arrayContaining(['contacts:write', 'interactions:write', 'tasks:write', 'workspace:manage']));
    expect(bySlug['rep']).toEqual(expect.arrayContaining(['contacts:write', 'memories:write']));
    expect(bySlug['rep']).not.toContain('workspace:manage');
    expect(bySlug['viewer']).toEqual(['accounts:read']);
    expect(bySlug['custom']).toEqual(['accounts:read']);
    const applied = (await sql<{ name: string }>('SELECT name FROM _mymark_migrations ORDER BY name')).map((r) => r.name);
    expect(applied).toEqual(['0000_baseline.sql', '0001_rbac_permission_backfill.sql']);
  });

  it('the 0001 backfill can be re-run without duplicating permissions', async () => {
    const c = pgClient();
    await c.connect();
    try {
      await c.query(fs.readFileSync(path.join(DRIZZLE, '0001_rbac_permission_backfill.sql'), 'utf8'));
    } finally {
      await c.end();
    }
    const [{ permissions }] = await sql<{ permissions: string[] }>("SELECT permissions FROM roles WHERE slug = 'owner'");
    expect(new Set(permissions).size).toBe(permissions.length);
  });

  it('the rollback SQL in 0001 removes only the added permissions', async () => {
    const text = fs.readFileSync(path.join(DRIZZLE, '0001_rbac_permission_backfill.sql'), 'utf8');
    const rollback = text
      .split('-- ROLLBACK')[1]
      .split('\n')
      .filter((l) => l.startsWith('-- ') && !/^-- [A-Z][a-z]/.test(l) && !l.includes('(manual)'))
      .map((l) => l.slice(3))
      .join('\n');
    await sql(rollback);
    const [{ permissions }] = await sql<{ permissions: string[] }>("SELECT permissions FROM roles WHERE slug = 'owner'");
    expect(permissions).toEqual(['accounts:read', 'accounts:write']);
  });
});
