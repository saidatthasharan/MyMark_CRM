import { createHmac } from 'crypto';
import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp, integrationEnabled, onboard, resetDatabase, sql } from './helpers.ts';

const KEY = 'integration-test-key-not-a-secret-0001', OLD = 'integration-test-key-not-a-secret-0002';
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function token(over: Record<string, unknown> = {}, o: { key?: string; alg?: string; kid?: string } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: o.alg ?? 'HS256', typ: 'JWT', kid: o.kid ?? 'mymark-connect' })}.${b64({ iss: 'mymark-connect', aud: 'mymark-crm-connect', tenant_id: 'alpha', scope: 'accounts:read contacts:read leads:read opportunities:read', iat: now, exp: now + 60, ...over })}`;
  return `${body}.${createHmac('sha256', o.key ?? KEY).update(body).digest('base64url')}`;
}

describe.skipIf(!integrationEnabled)('service API for MyMark Connect', () => {
  let app: express.Express;
  let tenantA: number;
  let tenantB: number;
  const get = (path: string, t: string | null = token()) => { const r = request(app).get(`/api/connect/v1/${path}`); return t === null ? r : r.set('Authorization', `Bearer ${t}`); };

  beforeAll(async () => {
    await resetDatabase();
    const crm = await buildApp();
    tenantA = await onboard(crm, 'alice', 'Alpha Traders');
    tenantB = await onboard(crm, 'bob', 'Beta Logistics');
    Object.assign(process.env, { CONNECT_SIGNING_KEY: `${KEY},${OLD}`, CONNECT_CLIENT_ID: 'mymark-connect', CONNECT_TENANT_MAP: JSON.stringify({ [tenantA]: 'alpha', [tenantB]: 'beta' }) });
    app = express();
    (await import('../../src/server/connect/serviceApi.ts')).registerConnectApi(app);
  });

  it('returns only the records of the workspace in the token', async () => {
    for (const [resource, table] of [['accounts', 'accounts'], ['contacts', 'contacts'], ['leads', 'leads'], ['opportunities', 'opportunities']]) {
      for (const [name, id] of [['alpha', tenantA], ['beta', tenantB]] as const) {
        const want = (await sql<{ id: number }>(`SELECT id FROM ${table} WHERE tenant_id = $1 ORDER BY id`, [id])).map((r) => r.id);
        const res = await get(resource, token({ tenant_id: name }));
        expect(res.status).toBe(200);
        expect(want.length).toBeGreaterThan(0);
        expect(res.body.data.map((r: { id: number }) => r.id)).toEqual(want);
      }
    }
  });

  it('refuses every kind of bad token with the same answer', async () => {
    const now = Math.floor(Date.now() / 1000);
    const bad = [null, 'nope', token({}, { key: 'x'.repeat(40) }), token({}, { alg: 'none' }), token({}, { kid: 'other' }), token({ iss: 'other' }), token({ aud: 'mymark-erp-adapter' }), token({ tenant_id: 'gamma' }),
      token({ iat: now - 400, exp: now - 100 }), token({ iat: now, exp: now + 3600 }), token({ iat: now + 200, exp: now + 260 }), `${token().split('.').slice(0, 2).join('.')}.`];
    for (const t of bad) {
      const res = await get('accounts', t);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid service token.' });
    }
    expect((await get('accounts', token({}, { key: OLD }))).status).toBe(200);
  });

  it('needs the right scope, known lists and sane paging', async () => {
    expect((await get('contacts', token({ scope: 'accounts:read' }))).status).toBe(403);
    for (const p of ['users', 'constructor', '__proto__']) expect((await get(p)).status).toBe(404);
    for (const q of ['limit=0', 'limit=201', 'after=-1', 'after=x', 'tenant=2']) expect((await get(`accounts?${q}`)).status).toBe(400);
    const res = await request(app).post('/api/connect/v1/accounts').set('Authorization', `Bearer ${token()}`).send({});
    expect(res.status).toBe(404);
  });

  it('pages through everything exactly once', async () => {
    const seen: number[] = [];
    for (let after: number | null = 0; after !== null; ) {
      const res = await get(`accounts?after=${after}&limit=2`);
      expect(res.body.data.length).toBeLessThanOrEqual(2);
      seen.push(...res.body.data.map((r: { id: number }) => r.id));
      after = res.body.next;
    }
    expect(seen).toEqual((await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id', [tenantA])).map((r) => r.id));
  });

  it('returns the listed fields only, the ERP link, and nothing but the ID of deleted records', async () => {
    const [first, second] = (await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 2', [tenantA])).map((r) => r.id);
    const [integration] = await sql<{ id: number }>("SELECT id FROM integrations WHERE tenant_id = $1 AND product_key = 'erp_ops'", [tenantA]);
    await sql("INSERT INTO external_record_mappings (tenant_id, integration_id, local_entity, local_id, external_entity, external_id) VALUES ($1,$2,'account',$3,'erpnext_customer','CUST-0001')", [tenantA, integration.id, first]);
    await sql("UPDATE accounts SET custom_fields = '{\"secret\":\"do-not-send\"}' WHERE id = $1", [first]);
    await sql('UPDATE accounts SET deleted_at = now() WHERE id = $1', [second]);
    const rows = (await get('accounts')).body.data;
    expect(Object.keys(rows[0]).sort()).toEqual(['city', 'country', 'deleted', 'email', 'erpCustomerId', 'id', 'name', 'phone', 'status', 'updatedAt', 'website']);
    expect(rows[0].erpCustomerId).toBe('CUST-0001');
    expect(JSON.stringify(rows)).not.toContain('do-not-send');
    expect(Object.keys(rows[1]).sort()).toEqual(['deleted', 'id', 'updatedAt']);
    const children = await sql<{ id: number }>('SELECT id FROM contacts WHERE account_id = $1', [second]);
    const people = (await get('contacts')).body.data;
    expect(children.length).toBeGreaterThan(0);
    for (const c of children) expect(people.find((p: { id: number }) => p.id === c.id).deleted).toBe(true);
  });

  it('writes one audit row per read-through', async () => {
    const count = async () => Number((await sql<{ n: string }>("SELECT count(*) AS n FROM audit_logs WHERE tenant_id = $1 AND action = 'connect.read' AND entity_type = 'leads'", [tenantA]))[0].n);
    const before = await count();
    await get('leads');
    await get('leads?after=1');
    expect(await count()).toBe(before + 1);
  });

  it('is off unless fully configured, and refuses weak or ambiguous settings', async () => {
    const { readConnectSettings } = await import('../../src/server/connect/serviceApi.ts');
    const env = { CONNECT_SIGNING_KEY: KEY, CONNECT_CLIENT_ID: 'c', CONNECT_TENANT_MAP: '{"1":"a"}' };
    for (const k of Object.keys(env)) expect(readConnectSettings({ ...env, [k]: '' })).toBeNull();
    expect(() => readConnectSettings({ ...env, CONNECT_SIGNING_KEY: 'short' })).toThrow(/32 characters/);
    expect(() => readConnectSettings({ ...env, CONNECT_TENANT_MAP: '{"1":"a","2":"a"}' })).toThrow(/same name/);
    const key = process.env['CONNECT_SIGNING_KEY'];
    delete process.env['CONNECT_SIGNING_KEY'];
    expect((await get('accounts')).status).toBe(503);
    process.env['CONNECT_SIGNING_KEY'] = key;
  });
});
