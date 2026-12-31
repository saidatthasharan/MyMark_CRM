/**
 * MyCuRe ⇄ ERP adapter integration (real PostgreSQL, stand-in adapter over real HTTP).
 * The stand-in verifies MyCuRe's service tokens exactly as the adapter does and records each call,
 * so these tests prove what MyCuRe sends (tenant, scope, idempotency key) and how it reacts.
 * The live end-to-end run against the real adapter + ERPNext is erp-e2e.test.ts.
 */
import http from 'http';
import { createHmac, randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, as, integrationEnabled, onboard, resetDatabase, sql } from './helpers.ts';

const KEY = 'erp-adapter-test-key';
const EVENTS_KEY = 'erp-events-test-key';

interface Seen { method: string; path: string; tenant: string; scope: string; sub: string; idem?: string; body?: any }

describe.skipIf(!integrationEnabled)('MyCuRe ⇄ ERP adapter integration', () => {
  let app: express.Express;
  let adapter: http.Server;
  const calls: Seen[] = [];
  let mode: 'ok' | 'validation' | 'unauthorized' = 'ok';
  let tenantA: number;
  let tenantB: number;
  let accountA: number;
  let accountB: number;
  let oppA: number;
  let oppB: number;

  beforeAll(async () => {
    adapter = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const [h, p, s] = String(req.headers.authorization ?? '').replace('Bearer ', '').split('.');
        const ok = s === createHmac('sha256', KEY).update(`${h}.${p}`).digest('base64url');
        if (!ok) return res.writeHead(401).end('{"error":{"code":"UNAUTHENTICATED"}}');
        const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
        calls.push({ method: req.method!, path: req.url!, tenant: claims.tenant_id, scope: claims.scope, sub: claims.sub, idem: req.headers['idempotency-key'] as string, body });
        const json = (status: number, b: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(b));
        if (mode === 'unauthorized') return json(403, { error: { code: 'FORBIDDEN', message: 'Not permitted' } });
        if (mode === 'validation') return json(422, { error: { code: 'ERP_VALIDATION', message: 'Item NO-SUCH not found' } });
        if (req.url!.startsWith('/erp/v1/customers') && req.method === 'POST') return json(201, { id: `${claims.tenant_id}:${body.name}`, name: body.name });
        if (req.url!.startsWith('/erp/v1/sales-orders')) return json(201, { id: `SO-${claims.tenant_id}-${calls.length}`, status: 'To Deliver and Bill', docStatus: 'submitted', grandTotal: 250, currency: 'INR' });
        if (req.url!.includes('/ar-summary')) return json(200, { outstanding: 0, overdue: 0, openInvoices: 0 });
        if (req.url!.includes('/invoices')) return json(200, { data: [] });
        if (req.url!.startsWith('/erp/v1/items')) return json(200, { data: [{ itemCode: 'POC-BOARD', name: 'Board' }] });
        // Existing ERP customers: each tenant only "has" ids carrying its own prefix (like separate sites).
        if (req.method === 'GET' && req.url!.startsWith('/erp/v1/customers?')) return json(200, { data: [{ id: `${claims.tenant_id}:Existing Co`, name: 'Existing Co' }] });
        if (req.method === 'GET' && req.url!.startsWith('/erp/v1/customers/')) {
          const id = decodeURIComponent(req.url!.slice('/erp/v1/customers/'.length));
          return id.startsWith(`${claims.tenant_id}:`) ? json(200, { id, name: id.split(':')[1] }) : json(404, { error: { code: 'NOT_FOUND' } });
        }
        json(404, { error: { code: 'NOT_FOUND' } });
      });
    });
    await new Promise<void>((r) => adapter.listen(0, '127.0.0.1', r));

    await resetDatabase();
    const { crmRouter } = await import('../../src/server/crmRoutes.ts');
    const { registerErpEventReceiver } = await import('../../src/server/erp/erpEvents.ts');
    app = express();
    registerErpEventReceiver(app);
    app.use(express.json());
    app.use('/api/v1', crmRouter);

    tenantA = await onboard(app, 'erp-alice', 'Alpha ERP Traders');
    tenantB = await onboard(app, 'erp-bob', 'Beta ERP Logistics');
    await addMember(app, 'erp-victor', tenantA, 'viewer');
    await addMember(app, 'erp-rita', tenantA, 'rep');
    [{ id: accountA }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantA]);
    [{ id: accountB }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantB]);
    [{ id: oppA }] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE tenant_id = $1 AND account_id = $2 ORDER BY id LIMIT 1', [tenantA, accountA]);
    [{ id: oppB }] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantB]);
  });

  afterAll(async () => {
    for (const k of ['ERP_ADAPTER_URL', 'ERP_ADAPTER_CLIENT_ID', 'ERP_ADAPTER_SIGNING_KEY', 'ERP_ADAPTER_TENANT_MAP', 'ERP_EVENTS_SIGNING_KEY']) delete process.env[k];
    await new Promise<void>((r) => adapter.close(() => r()));
  });

  const configure = () => {
    process.env['ERP_ADAPTER_URL'] = `http://127.0.0.1:${(adapter.address() as AddressInfo).port}`;
    process.env['ERP_ADAPTER_CLIENT_ID'] = 'mycure';
    process.env['ERP_ADAPTER_SIGNING_KEY'] = KEY;
    process.env['ERP_ADAPTER_TENANT_MAP'] = JSON.stringify({ [tenantA]: 'tenant-a', [tenantB]: 'tenant-b' });
    process.env['ERP_EVENTS_SIGNING_KEY'] = EVENTS_KEY;
  };
  const enableIntegration = async (uid: string, tenantId: number) => {
    const [{ id }] = await sql<{ id: number }>("SELECT id FROM integrations WHERE tenant_id = $1 AND product_key = 'erp_ops'", [tenantId]);
    const r = await as(app, uid).patch(`/api/v1/integrations/${id}`, { status: 'connected' });
    expect(r.status).toBe(200);
  };

  it('E01 refuses ERP actions when the server is not configured (503) and is invisible to the payload', async () => {
    const r = await as(app, 'erp-alice').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(r.status).toBe(409); // integration row is 'disconnected' in a standalone workspace
    configure();
    const r2 = await as(app, 'erp-alice').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(r2.status).toBe(409);
    expect(r2.body.code).toBe('ERP_DISABLED');
    delete process.env['ERP_ADAPTER_URL'];
    await enableIntegration('erp-alice', tenantA);
    const r3 = await as(app, 'erp-alice').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(r3.status).toBe(503);
    expect(r3.body.code).toBe('ERP_NOT_CONFIGURED');
    expect(calls).toHaveLength(0);
  });

  it('E02 enforces permissions: viewer cannot link or create orders; rep can link', async () => {
    configure();
    const v = as(app, 'erp-victor');
    const link = await v.post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(link.status).toBe(403);
    expect(link.body.requiredPermission).toBe('accounts:write');
    const so = await v.post(`/api/v1/opportunities/${oppA}/erp-sales-order`, { deliveryDate: '2027-03-31', lines: [{ itemCode: 'X', qty: 1 }] });
    expect(so.status).toBe(403);
    expect((await v.get('/api/v1/erp/status')).status).toBe(403);
    expect(calls).toHaveLength(0);
    const r = await as(app, 'erp-rita').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(r.status).toBe(201);
    expect(r.body.erpCustomerId).toMatch(/^tenant-a:/);
  });

  it('E03 is idempotent: a second link reuses the mapping; the adapter call carries a stable key', async () => {
    const before = calls.length;
    const again = await as(app, 'erp-alice').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
    expect(calls.length).toBe(before);
    const create = calls.find((c) => c.method === 'POST' && c.path === '/erp/v1/customers')!;
    expect(create).toMatchObject({ tenant: 'tenant-a', scope: 'customers:write', sub: 'erp-rita', idem: `mycure-t${tenantA}-account-${accountA}` });
    const rows = await sql("SELECT count(*)::int AS n FROM external_record_mappings WHERE tenant_id = $1 AND external_entity = 'erpnext_customer'", [tenantA]);
    expect(rows[0].n).toBe(1);
  });

  it('E04 isolates tenants: workspace A cannot touch B records, and B calls carry only tenant-b', async () => {
    const a = as(app, 'erp-alice');
    expect((await a.post(`/api/v1/accounts/${accountB}/erp-link`)).status).toBe(404);
    expect((await a.get(`/api/v1/accounts/${accountB}/erp-finance`)).status).toBe(404);
    expect((await a.post(`/api/v1/opportunities/${oppB}/erp-sales-order`, { deliveryDate: '2027-03-31', lines: [{ itemCode: 'X', qty: 1 }] })).status).toBe(404);
    await enableIntegration('erp-bob', tenantB);
    const b = await as(app, 'erp-bob').post(`/api/v1/accounts/${accountB}/erp-link`);
    expect(b.status).toBe(201);
    expect(b.body.erpCustomerId).toMatch(/^tenant-b:/);
    expect(calls.filter((c) => c.sub === 'erp-bob').every((c) => c.tenant === 'tenant-b')).toBe(true);
    expect(calls.filter((c) => c.sub !== 'erp-bob').every((c) => c.tenant === 'tenant-a')).toBe(true);
  });

  it('E05 finance view reads receivables and invoices for the linked ERP customer', async () => {
    const r = await as(app, 'erp-victor').get(`/api/v1/accounts/${accountA}/erp-finance`); // viewer may read
    expect(r.status).toBe(200);
    expect(r.body.receivables).toEqual({ outstanding: 0, overdue: 0, openInvoices: 0 });
    const last = calls.slice(-2).map((c) => c.path).sort();
    expect(last[0]).toMatch(/^\/erp\/v1\/customers\/tenant-a%3A.+\/ar-summary$/);
    expect(calls.slice(-2).every((c) => c.scope === 'invoices:read')).toBe(true);
  });

  it('E06 only a won opportunity becomes a sales order; creating it twice returns the same order', async () => {
    const body = { deliveryDate: '2027-03-31', submit: true, lines: [{ itemCode: 'POC-BOARD', qty: 2, rate: 125 }] };
    await sql("UPDATE opportunities SET status = 'open', stage = 'proposal' WHERE id = $1", [oppA]);
    const notWon = await as(app, 'erp-rita').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, body);
    expect(notWon.status).toBe(409);
    expect(notWon.body.code).toBe('OPPORTUNITY_NOT_WON');
    await sql("UPDATE opportunities SET status = 'won', stage = 'closed_won' WHERE id = $1", [oppA]);
    const bad = await as(app, 'erp-rita').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, { ...body, lines: [{ itemCode: 'X', qty: -1 }] });
    expect(bad.status).toBe(400);
    const so = await as(app, 'erp-rita').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, body);
    expect(so.status).toBe(201);
    const sent = calls.find((c) => c.path === '/erp/v1/sales-orders')!;
    expect(sent).toMatchObject({ tenant: 'tenant-a', scope: 'sales-orders:write', idem: `mycure-t${tenantA}-opportunity-${oppA}` });
    expect(sent.body.customerId).toMatch(/^tenant-a:/);
    const again = await as(app, 'erp-rita').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, body);
    expect(again.status).toBe(200);
    expect(again.body.erpSalesOrderId).toBe(so.body.erpSalesOrderId);
    const audit = await sql("SELECT action FROM audit_logs WHERE tenant_id = $1 AND action LIKE 'erp.%' ORDER BY id", [tenantA]);
    expect(audit.map((a) => a.action)).toEqual(['erp.customer_linked', 'erp.sales_order_created']);
  });

  it('E07 translates adapter errors: validation -> 422 with message; refused credentials -> 502 without detail', async () => {
    await sql("UPDATE opportunities SET status = 'won' WHERE tenant_id = $1", [tenantA]);
    const [{ id: opp2 }] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE tenant_id = $1 AND id <> $2 ORDER BY id LIMIT 1', [tenantA, oppA]);
    mode = 'validation';
    const v = await as(app, 'erp-alice').post(`/api/v1/opportunities/${opp2}/erp-sales-order`, { deliveryDate: '2027-03-31', lines: [{ itemCode: 'NO-SUCH', qty: 1 }] });
    expect(v.status).toBe(422);
    expect(v.body.error).toBe('Item NO-SUCH not found');
    mode = 'unauthorized';
    const u = await as(app, 'erp-alice').get(`/api/v1/erp/items`);
    expect(u.status).toBe(502);
    expect(u.body.code).toBe('ERP_INTEGRATION_MISCONFIGURED');
    mode = 'ok';
    process.env['ERP_ADAPTER_URL'] = 'http://127.0.0.1:1';
    const down = await as(app, 'erp-alice').get(`/api/v1/erp/items`);
    expect(down.status).toBe(503);
    configure();
  });

  it('E08 signed adapter events update the right workspace only; bad, stale and replayed events are refused', async () => {
    const [{ external_id: soId }] = await sql<{ external_id: string }>("SELECT external_id FROM external_record_mappings WHERE tenant_id = $1 AND external_entity = 'erpnext_sales_order'", [tenantA]);
    const send = (ev: object, opts: { ts?: number; key?: string } = {}) => {
      const raw = JSON.stringify(ev);
      const ts = opts.ts ?? Math.floor(Date.now() / 1000);
      const sig = 'v1=' + createHmac('sha256', opts.key ?? EVENTS_KEY).update(`${ts}.${raw}`).digest('hex');
      return request(app).post('/api/integrations/erp/events').set('Content-Type', 'application/json').set('X-MyMark-Timestamp', String(ts)).set('X-MyMark-Signature', sig).send(raw);
    };
    const ev = { id: randomUUID(), tenantId: 'tenant-a', type: 'erp.sales_order.submitted', occurredAt: new Date().toISOString(), data: { erpDoctype: 'Sales Order', erpName: soId, mymarkRef: null } };
    expect((await send(ev, { key: 'wrong' })).status).toBe(401);
    expect((await send(ev, { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
    const ok = await send(ev);
    expect(ok.status).toBe(202);
    expect(ok.body.matched).toBe(true);
    expect((await send(ev)).body.duplicate).toBe(true);
    const [m] = await sql("SELECT sync_status FROM external_record_mappings WHERE tenant_id = $1 AND external_id = $2", [tenantA, soId]);
    expect(m.sync_status).toBe('synced');
    // An event from tenant-b naming tenant-a's sales order must not touch workspace A.
    const cross = await send({ ...ev, id: randomUUID(), tenantId: 'tenant-b' });
    expect(cross.status).toBe(202);
    expect(cross.body.matched).toBe(false);
    const audit = await sql("SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = $1 AND action = 'erp.event.sales_order.submitted'", [tenantA]);
    expect(audit[0].n).toBe(1);
    const bad = await request(app).post('/api/integrations/erp/events').set('Content-Type', 'application/json').send('{}');
    expect(bad.status).toBe(401);
  });

  it('E09 links an account to an EXISTING ERP customer (R1): no duplicate created, one ERP customer per account, tenant-checked', async () => {
    const accs = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 AND id <> $2 ORDER BY id LIMIT 2', [tenantA, accountA]);
    const [a2, a3] = accs.map((a) => a.id);
    const createsBefore = calls.filter((c) => c.method === 'POST' && c.path === '/erp/v1/customers').length;
    const search = await as(app, 'erp-victor').get('/api/v1/erp/customers?search=Existing');
    expect(search.status).toBe(200);
    expect(search.body.customers[0]).toMatchObject({ id: 'tenant-a:Existing Co', linkedAccountId: null });
    expect((await as(app, 'erp-victor').post(`/api/v1/accounts/${a2}/erp-link`, { erpCustomerId: 'tenant-a:Existing Co' })).status).toBe(403);
    const link = await as(app, 'erp-rita').post(`/api/v1/accounts/${a2}/erp-link`, { erpCustomerId: 'tenant-a:Existing Co' });
    expect(link.status).toBe(200);
    expect(link.body).toMatchObject({ created: false, erpCustomerId: 'tenant-a:Existing Co' });
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/erp/v1/customers').length).toBe(createsBefore);
    expect(calls.at(-1)).toMatchObject({ method: 'GET', scope: 'customers:read', tenant: 'tenant-a' });
    expect((await as(app, 'erp-rita').post(`/api/v1/accounts/${a2}/erp-link`, { erpCustomerId: 'tenant-a:Existing Co' })).status).toBe(200);
    const dup = await as(app, 'erp-rita').post(`/api/v1/accounts/${a3}/erp-link`, { erpCustomerId: 'tenant-a:Existing Co' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('ERP_CUSTOMER_ALREADY_LINKED');
    const relink = await as(app, 'erp-rita').post(`/api/v1/accounts/${a2}/erp-link`, { erpCustomerId: 'tenant-a:Other Co' });
    expect(relink.status).toBe(409);
    expect(relink.body.code).toBe('ACCOUNT_ALREADY_LINKED');
    const [{ id: b2 }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 AND id <> $2 ORDER BY id LIMIT 1', [tenantB, accountB]);
    const cross = await as(app, 'erp-bob').post(`/api/v1/accounts/${b2}/erp-link`, { erpCustomerId: 'tenant-a:Existing Co' });
    expect(cross.status).toBe(404);
    expect((await as(app, 'erp-rita').post(`/api/v1/accounts/${a3}/erp-link`, { erpCustomerId: 'x', extra: 1 })).status).toBe(400);
    const after = await as(app, 'erp-alice').get('/api/v1/erp/customers');
    expect(after.body.customers[0].linkedAccountId).toBe(a2);
    const audit = await sql("SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = $1 AND action = 'erp.customer_linked_existing'", [tenantA]);
    expect(audit[0].n).toBe(1);
  });

  it('E10 two people linking at once cannot give one ERP customer to two accounts', async () => {
    const accs = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 AND id <> $2 ORDER BY id LIMIT 2', [tenantB, accountB]);
    const both = await Promise.all(accs.map((a) => as(app, 'erp-bob').post(`/api/v1/accounts/${a.id}/erp-link`, { erpCustomerId: 'tenant-b:Shared Co' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const rows = await sql("SELECT count(*)::int AS n FROM external_record_mappings WHERE external_id = 'tenant-b:Shared Co'");
    expect(rows[0].n).toBe(1);
    // The same account created twice at once ends with one link and no error.
    const [free] = await sql<{ id: number }>("SELECT id FROM accounts a WHERE tenant_id = $1 AND NOT EXISTS (SELECT 1 FROM external_record_mappings m WHERE m.tenant_id = $1 AND m.local_entity = 'account' AND m.external_entity = 'erpnext_customer' AND m.local_id = a.id) LIMIT 1", [tenantB]);
    const twice = await Promise.all([1, 2].map(() => as(app, 'erp-bob').post(`/api/v1/accounts/${free.id}/erp-link`)));
    expect(twice.every((r) => r.status < 300)).toBe(true);
    // The database itself refuses a second link, whatever the timing.
    await expect(sql("INSERT INTO external_record_mappings (tenant_id, integration_id, local_entity, local_id, external_entity, external_id) SELECT tenant_id, integration_id, local_entity, local_id + 100000, external_entity, external_id FROM external_record_mappings WHERE external_id = 'tenant-b:Shared Co'")).rejects.toThrow(/uq_ext_mappings_erp_external/);
  });

  it('E11 an event that could not be saved is handled when the adapter sends it again', async () => {
    const [{ external_id: name }] = await sql<{ external_id: string }>("SELECT external_id FROM external_record_mappings WHERE tenant_id = $1 AND external_entity = 'erpnext_customer' LIMIT 1", [tenantA]);
    const raw = JSON.stringify({ id: randomUUID(), tenantId: 'tenant-a', type: 'erp.customer.updated', occurredAt: new Date().toISOString(), data: { erpDoctype: 'Customer', erpName: name, mymarkRef: null } });
    const send = () => {
      const ts = String(Math.floor(Date.now() / 1000));
      return request(app).post('/api/integrations/erp/events').set('Content-Type', 'application/json').set('X-MyMark-Timestamp', ts)
        .set('X-MyMark-Signature', 'v1=' + createHmac('sha256', EVENTS_KEY).update(`${ts}.${raw}`).digest('hex')).send(raw);
    };
    await sql('ALTER TABLE external_record_mappings RENAME TO mappings_away');
    try { expect((await send()).status).toBe(500); } finally { await sql('ALTER TABLE mappings_away RENAME TO external_record_mappings'); }
    const again = await send();
    expect(again.status).toBe(202);
    expect(again.body.matched).toBe(true);
  });

  it('E12 a user who is not active gets no access', async () => {
    await sql("UPDATE users SET status = 'inactive' WHERE uid = 'erp-victor'");
    expect((await as(app, 'erp-victor').get('/api/v1/accounts')).status).toBe(403);
    await sql("UPDATE users SET status = 'active' WHERE uid = 'erp-victor'");
    expect((await as(app, 'erp-victor').get('/api/v1/accounts')).status).toBe(200);
  });
});
