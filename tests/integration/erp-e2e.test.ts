/**
 * LIVE end-to-end: MyCuRe (this app, real PostgreSQL) -> MyMark ERP adapter (real process)
 * -> MyResoPlan ERPNext sites (tenant-a / tenant-b) -> signed webhooks -> adapter -> MyCuRe.
 *
 * Runs only when ERP_E2E=1 and the adapter is running (see docs/api/erp-integration.md):
 *   ERP_ADAPTER_URL, ERP_ADAPTER_CLIENT_ID, ERP_ADAPTER_SIGNING_KEY, ERP_EVENTS_SIGNING_KEY,
 *   ERP_E2E_EVENTS_PORT (where the adapter delivers events to this test's app).
 * Values come from the operator's secret store at run time, never from the repository.
 */
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, integrationEnabled, onboard, resetDatabase, sql } from './helpers.ts';
import { mintServiceToken, readAdapterSettings } from '../../src/server/erp/adapterClient.ts';

const enabled = integrationEnabled && process.env['ERP_E2E'] === '1';
const RUN = Date.now().toString(36);

async function waitFor<T>(fn: () => Promise<T | undefined | false>, ms: number): Promise<T | undefined> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return undefined;
}

describe.skipIf(!enabled)('LIVE MyCuRe -> adapter -> ERPNext end-to-end', () => {
  let app: express.Express;
  let server: Server;
  let tenantA: number;
  let tenantB: number;
  let accountA: number;
  let accountB: number;
  let oppA: number;
  const out: Record<string, unknown> = { run: RUN };

  beforeAll(async () => {
    process.env['ERP_IDEMPOTENCY_PREFIX'] = `mycure-e2e-${RUN}`;
    await resetDatabase();
    const { crmRouter } = await import('../../src/server/crmRoutes.ts');
    const { registerErpEventReceiver } = await import('../../src/server/erp/erpEvents.ts');
    app = express();
    registerErpEventReceiver(app);
    app.use(express.json());
    app.use('/api/v1', crmRouter);
    server = await new Promise<Server>((r) => {
      const s = app.listen(Number(process.env['ERP_E2E_EVENTS_PORT']), '127.0.0.1', () => r(s));
    });
    tenantA = await onboard(app, 'e2e-alice', `E2E Alpha ${RUN}`);
    tenantB = await onboard(app, 'e2e-bob', `E2E Beta ${RUN}`);
    process.env['ERP_ADAPTER_TENANT_MAP'] = JSON.stringify({ [tenantA]: 'tenant-a', [tenantB]: 'tenant-b' });
    for (const [uid, t] of [['e2e-alice', tenantA], ['e2e-bob', tenantB]] as const) {
      const [{ id }] = await sql<{ id: number }>("SELECT id FROM integrations WHERE tenant_id = $1 AND product_key = 'erp_ops'", [t]);
      expect((await as(app, uid).patch(`/api/v1/integrations/${id}`, { status: 'connected' })).status).toBe(200);
    }
    // Both sample workspaces seed the SAME account names. Suffix them per workspace and run, so a record
    // found under the other tenant can only mean a leak (first live run: identical names made tenant-b's
    // own, separate customer look like tenant-a's — a test flaw, see the Phase 7 evidence).
    await sql('UPDATE accounts SET name = name || $2 WHERE tenant_id = $1', [tenantA, ` (E2E A ${RUN})`]);
    await sql('UPDATE accounts SET name = name || $2 WHERE tenant_id = $1', [tenantB, ` (E2E B ${RUN})`]);
    [{ id: accountA }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantA]);
    [{ id: accountB }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantB]);
    [{ id: oppA }] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantA]);
  }, 120000);

  afterAll(async () => {
    if (process.env['ERP_E2E_OUT']) {
      const fs = await import('fs');
      fs.writeFileSync(process.env['ERP_E2E_OUT'], JSON.stringify(out, null, 1) + '\n');
    }
    await new Promise<void>((r) => server?.close(() => r()));
  });

  it('L01 status: configured, connected and the adapter accepts this workspace', async () => {
    const r = await as(app, 'e2e-alice').get('/api/v1/erp/status');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ configured: true, connected: true, reachable: true, integrationStatus: 'connected' });
  });

  it('L02 linking a CRM account creates a real ERPNext customer in tenant-a (idempotent)', async () => {
    const r = await as(app, 'e2e-alice').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(r.status).toBe(201);
    expect(r.body.erpCustomerId).toContain(`(E2E A ${RUN})`);
    out['erpCustomerA'] = r.body.erpCustomerId;
    const again = await as(app, 'e2e-alice').post(`/api/v1/accounts/${accountA}/erp-link`);
    expect(again.status).toBe(200);
    expect(again.body.erpCustomerId).toBe(r.body.erpCustomerId);
  });

  it('L03 finance view returns real ERPNext receivables for the linked customer', async () => {
    const r = await as(app, 'e2e-alice').get(`/api/v1/accounts/${accountA}/erp-finance`);
    expect(r.status).toBe(200);
    expect(r.body.receivables).toMatchObject({ outstanding: 0, openInvoices: 0 });
    expect(r.body.invoices).toEqual([]);
  });

  it('L04 a won opportunity becomes a submitted ERPNext sales order', async () => {
    const items = await as(app, 'e2e-alice').get('/api/v1/erp/items?search=POC%20Desk%20Board&limit=5');
    expect(items.status).toBe(200);
    const item = items.body.items.find((i: any) => i.isStockItem);
    expect(item).toBeTruthy();
    const notWon = await as(app, 'e2e-alice').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, { deliveryDate: '2027-03-31', lines: [{ itemCode: item.itemCode, qty: 1 }] });
    expect([409, 201]).toContain(notWon.status); // sample data may already contain a won deal
    if (notWon.status === 201) throw new Error('first sample opportunity unexpectedly already won');
    expect((await as(app, 'e2e-alice').patch(`/api/v1/opportunities/${oppA}`, { stage: 'closed_won' })).status).toBe(200);
    const body = { deliveryDate: '2027-03-31', submit: true, lines: [{ itemCode: item.itemCode, qty: 2, rate: 125, warehouse: 'Stores - TAM' }] };
    const so = await as(app, 'e2e-alice').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, body);
    expect(so.status).toBe(201);
    expect(so.body.salesOrder).toMatchObject({ docStatus: 'submitted', grandTotal: 250 });
    out['erpSalesOrderA'] = so.body.erpSalesOrderId;
    const again = await as(app, 'e2e-alice').post(`/api/v1/opportunities/${oppA}/erp-sales-order`, body);
    expect(again.status).toBe(200);
    expect(again.body.erpSalesOrderId).toBe(so.body.erpSalesOrderId);
  });

  it('L05 ERPNext webhooks flow back: the CRM links are marked synced by signed adapter events', async () => {
    const synced = await waitFor(async () => {
      const rows = await sql<{ external_entity: string; sync_status: string }>(
        "SELECT external_entity, sync_status FROM external_record_mappings WHERE tenant_id = $1 AND external_entity LIKE 'erpnext_%'",
        [tenantA]
      );
      return rows.length === 2 && rows.every((r) => r.sync_status === 'synced') ? rows : undefined;
    }, 90000);
    expect(synced).toBeTruthy();
    const events = await sql<{ action: string }>("SELECT action FROM audit_logs WHERE tenant_id = $1 AND action LIKE 'erp.event.%'", [tenantA]);
    out['eventsReceivedA'] = [...new Set(events.map((e) => e.action))].sort();
    expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(['erp.event.customer.created', 'erp.event.sales_order.submitted']));
  });

  it('L06 tenant isolation across the whole chain: workspace B lands in tenant-b and cannot see tenant-a', async () => {
    const b = await as(app, 'e2e-bob').post(`/api/v1/accounts/${accountB}/erp-link`);
    expect(b.status).toBe(201);
    out['erpCustomerB'] = b.body.erpCustomerId;
    expect(b.body.erpCustomerId).toContain(`(E2E B ${RUN})`);
    expect((await as(app, 'e2e-bob').get(`/api/v1/accounts/${accountA}/erp-finance`)).status).toBe(404);
    // Directly at the adapter with workspace B's tenant: tenant-a's customer does not exist there.
    const s = readAdapterSettings()!;
    const res = await fetch(`${s.baseUrl}/erp/v1/customers/${encodeURIComponent(String(out['erpCustomerA']))}`, {
      headers: { Authorization: `Bearer ${mintServiceToken(s, 'tenant-b', 'customers:read', 'e2e-bob')}` },
    });
    expect(res.status).toBe(404);
    const resA = await fetch(`${s.baseUrl}/erp/v1/customers/${encodeURIComponent(String(out['erpCustomerA']))}`, {
      headers: { Authorization: `Bearer ${mintServiceToken(s, 'tenant-a', 'customers:read', 'e2e-alice')}` },
    });
    expect(resA.status).toBe(200);
    expect(((await resA.json()) as any).mymarkRef).toBe(`mycure-e2e-${RUN}-t${tenantA}-account-${accountA}`);
  });

  it('L07 R1 live: link to an EXISTING ERPNext customer with real invoices; tenant-b cannot link it', async () => {
    const [{ id: a2 }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 AND id <> $2 ORDER BY id LIMIT 1', [tenantA, accountA]);
    const found = await as(app, 'e2e-alice').get('/api/v1/erp/customers?search=POC%20Customer%20A1');
    expect(found.status).toBe(200);
    expect(found.body.customers.map((c: any) => c.id)).toContain('POC Customer A1');
    const link = await as(app, 'e2e-alice').post(`/api/v1/accounts/${a2}/erp-link`, { erpCustomerId: 'POC Customer A1' });
    expect(link.status).toBe(200);
    expect(link.body.created).toBe(false);
    const fin = await as(app, 'e2e-alice').get(`/api/v1/accounts/${a2}/erp-finance`);
    expect(fin.status).toBe(200);
    expect(fin.body.receivables.outstanding).toBeGreaterThan(0);
    expect(fin.body.invoices.length).toBeGreaterThan(0);
    out['existingCustomerLinkA'] = { erpCustomerId: link.body.erpCustomerId, outstanding: fin.body.receivables.outstanding, invoices: fin.body.invoices.length };
    const [{ id: b2 }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 AND id <> $2 ORDER BY id LIMIT 1', [tenantB, accountB]);
    const cross = await as(app, 'e2e-bob').post(`/api/v1/accounts/${b2}/erp-link`, { erpCustomerId: 'POC Customer A1' });
    expect(cross.status).toBe(404); // exists only in tenant-a (checked in the ERPNext databases)
  });
});
