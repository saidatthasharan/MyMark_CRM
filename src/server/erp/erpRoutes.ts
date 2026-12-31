/**
 * MyCuRe ⇄ MyResoPlan routes. All ERP data goes through the MyMark ERP adapter (adapterClient.ts).
 *
 * Every route: authenticated (crmRouter's requireAuth), tenant-scoped via resolveTenantContext,
 * permission-checked, and records an audit-log row for writes.
 *
 * Links are stored in the existing external_record_mappings table against the tenant's existing
 * 'erp_ops' integration row, with externalEntity 'erpnext_customer' / 'erpnext_sales_order'.
 * (The sample-data seeder's demo rows use 'erp_customer' and are left untouched.)
 */
import type { Response, Router } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { externalRecordMappings, integrations, opportunities } from '../../db/schema.ts';
import type { AuthRequest } from '../../middleware/auth.ts';
import { requirePermission } from '../permissions.ts';
import { resolveTenantContext, writeAuditLog, type TenantContext } from '../context.ts';
import { findActiveAccount } from '../recordGuards.ts';
import { callAdapter, erpTenantFor, ErpIntegrationError, idempotencyKey, readAdapterSettings } from './adapterClient.ts';

export const ERP_CUSTOMER = 'erpnext_customer';
export const ERP_SALES_ORDER = 'erpnext_sales_order';

const parseId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const erpCode = z.string().trim().min(1).max(140).regex(/^[^\u0000-\u001f<>]+$/);
const salesOrderSchema = z.object({
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  submit: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        itemCode: erpCode,
        qty: z.number().positive().max(1e9),
        rate: z.number().min(0).max(1e12).optional(),
        warehouse: erpCode.optional(),
      }).strict()
    )
    .min(1)
    .max(200),
}).strict();

function sendErpError(res: Response, err: unknown, fallback: string) {
  if (err instanceof ErpIntegrationError) {
    if (err.retryAfterSec) res.setHeader('Retry-After', String(err.retryAfterSec));
    res.status(err.httpStatus).json({ error: err.message, code: err.code });
    return;
  }
  console.error(fallback, err);
  res.status(500).json({ error: fallback });
}

/** The tenant's erp_ops integration row; it must exist and not be switched off by the workspace admin. */
async function activeErpIntegration(tenantId: number) {
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.tenantId, tenantId), eq(integrations.productKey, 'erp_ops')))
    .limit(1);
  if (!row) throw new ErpIntegrationError(409, 'ERP_NOT_CONNECTED', 'This workspace has no ERP integration.');
  if (row.status === 'disconnected') throw new ErpIntegrationError(409, 'ERP_DISABLED', 'The ERP integration is switched off for this workspace.');
  return row;
}

async function findMapping(tenantId: number, integrationId: number, localEntity: string, localId: number, externalEntity: string) {
  const [m] = await db
    .select()
    .from(externalRecordMappings)
    .where(
      and(
        eq(externalRecordMappings.tenantId, tenantId),
        eq(externalRecordMappings.integrationId, integrationId),
        eq(externalRecordMappings.localEntity, localEntity),
        eq(externalRecordMappings.localId, localId),
        eq(externalRecordMappings.externalEntity, externalEntity)
      )
    )
    .limit(1);
  return m ?? null;
}

/** Saves a link. If someone else saved one at the same moment, returns theirs when it is the same link, otherwise refuses. */
async function saveMapping(values: { tenantId: number; integrationId: number; localEntity: string; localId: number; externalEntity: string; externalId: string }) {
  const [mapping] = await db.insert(externalRecordMappings).values({ ...values, syncStatus: 'linked' }).onConflictDoNothing().returning();
  if (mapping) return mapping;
  const now = await findMapping(values.tenantId, values.integrationId, values.localEntity, values.localId, values.externalEntity);
  if (now?.externalId === values.externalId) return now;
  throw new ErpIntegrationError(409, 'ERP_LINK_CONFLICT', now ? `This record is already linked to ERP record ${now.externalId}.` : 'That ERP record is already linked to another record.');
}

/**
 * Ensures the CRM account exists in the ERP as a Customer. Idempotent at both ends:
 * an existing mapping is reused, and the adapter call carries a stable Idempotency-Key so a retry
 * after a crash between "ERP created" and "mapping saved" returns the same ERP customer.
 */
async function ensureCustomerLink(ctx: TenantContext, accountId: number) {
  const integration = await activeErpIntegration(ctx.tenantId);
  const account = await findActiveAccount(ctx.tenantId, accountId);
  if (!account) throw new ErpIntegrationError(404, 'NOT_FOUND', 'Account not found.');
  const existing = await findMapping(ctx.tenantId, integration.id, 'account', accountId, ERP_CUSTOMER);
  if (existing) return { mapping: existing, created: false, integration };

  const { data } = await callAdapter<{ id: string }>({
    crmTenantId: ctx.tenantId,
    actor: ctx.uid,
    scope: 'customers:write',
    method: 'POST',
    path: '/erp/v1/customers',
    body: { name: account.name, type: 'Company' },
    idempotencyKey: idempotencyKey(ctx.tenantId, 'account', accountId),
  });
  const mapping = await saveMapping({
    tenantId: ctx.tenantId,
    integrationId: integration.id,
    localEntity: 'account',
    localId: accountId,
    externalEntity: ERP_CUSTOMER,
    externalId: data.id,
  });
  await db.update(integrations).set({ lastSyncAt: new Date() }).where(eq(integrations.id, integration.id));
  await writeAuditLog(ctx, 'erp.customer_linked', 'account', accountId, `Linked account "${account.name}" to ERP customer ${data.id}.`);
  return { mapping, created: true, integration };
}

/**
 * Links a CRM account to an ERP customer that ALREADY exists in the workspace's ERP tenant (review
 * finding R1: creating a new customer every time duplicated customers the ERP already had).
 * The adapter confirms the customer exists in THIS workspace's ERP tenant (another tenant's id is 404).
 * One ERP customer may be linked to only one CRM account per workspace.
 */
async function linkExistingCustomer(ctx: TenantContext, accountId: number, erpCustomerId: string) {
  const integration = await activeErpIntegration(ctx.tenantId);
  const account = await findActiveAccount(ctx.tenantId, accountId);
  if (!account) throw new ErpIntegrationError(404, 'NOT_FOUND', 'Account not found.');
  const existing = await findMapping(ctx.tenantId, integration.id, 'account', accountId, ERP_CUSTOMER);
  if (existing) {
    if (existing.externalId === erpCustomerId) return { mapping: existing, created: false };
    throw new ErpIntegrationError(409, 'ACCOUNT_ALREADY_LINKED', `This account is already linked to ERP customer ${existing.externalId}.`);
  }
  const [taken] = await db
    .select({ localId: externalRecordMappings.localId })
    .from(externalRecordMappings)
    .where(
      and(
        eq(externalRecordMappings.tenantId, ctx.tenantId),
        eq(externalRecordMappings.integrationId, integration.id),
        eq(externalRecordMappings.localEntity, 'account'),
        eq(externalRecordMappings.externalEntity, ERP_CUSTOMER),
        eq(externalRecordMappings.externalId, erpCustomerId)
      )
    )
    .limit(1);
  if (taken) throw new ErpIntegrationError(409, 'ERP_CUSTOMER_ALREADY_LINKED', 'That ERP customer is already linked to another account.');
  const { data } = await callAdapter<{ id: string; name: string }>({
    crmTenantId: ctx.tenantId,
    actor: ctx.uid,
    scope: 'customers:read',
    method: 'GET',
    path: `/erp/v1/customers/${encodeURIComponent(erpCustomerId)}`,
  });
  const mapping = await saveMapping({ tenantId: ctx.tenantId, integrationId: integration.id, localEntity: 'account', localId: accountId, externalEntity: ERP_CUSTOMER, externalId: data.id });
  await db.update(integrations).set({ lastSyncAt: new Date() }).where(eq(integrations.id, integration.id));
  await writeAuditLog(ctx, 'erp.customer_linked_existing', 'account', accountId, `Linked account "${account.name}" to existing ERP customer ${data.id}.`);
  return { mapping, created: false };
}

export function registerErpRoutes(router: Router) {
  // Connection status for workspace admins.
  router.get('/erp/status', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'integrations:manage')) return;
      const configured = readAdapterSettings() !== null;
      const connected = configured && erpTenantFor(ctx.tenantId) !== null;
      const [row] = await db
        .select({ status: integrations.status, lastSyncAt: integrations.lastSyncAt })
        .from(integrations)
        .where(and(eq(integrations.tenantId, ctx.tenantId), eq(integrations.productKey, 'erp_ops')))
        .limit(1);
      let reachable = false;
      if (connected) {
        try {
          await callAdapter({ crmTenantId: ctx.tenantId, actor: ctx.uid, scope: 'items:read', method: 'GET', path: '/erp/v1/items?limit=1' });
          reachable = true;
        } catch {
          reachable = false;
        }
      }
      res.json({ configured, connected, reachable, integrationStatus: row?.status ?? null, lastSyncAt: row?.lastSyncAt ?? null });
    } catch (err) {
      sendErpError(res, err, 'Failed to load ERP status.');
    }
  });

  // Sellable items (to build sales-order lines from a won opportunity).
  router.get('/erp/items', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'opportunities:read')) return;
      const q = z
        .object({ search: z.string().trim().max(60).regex(/^[\p{L}\p{N} .,&@'-]*$/u).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) })
        .safeParse(req.query);
      if (!q.success) {
        res.status(400).json({ error: 'Invalid item search.' });
        return;
      }
      await activeErpIntegration(ctx.tenantId);
      const params = new URLSearchParams({ limit: String(q.data.limit), ...(q.data.search ? { search: q.data.search } : {}) });
      const { data } = await callAdapter({ crmTenantId: ctx.tenantId, actor: ctx.uid, scope: 'items:read', method: 'GET', path: `/erp/v1/items?${params}` });
      res.json({ items: data.data });
    } catch (err) {
      sendErpError(res, err, 'Failed to load ERP items.');
    }
  });

  // Search ERP customers (to pick an existing one when linking an account). Shows which are already linked.
  router.get('/erp/customers', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'accounts:read')) return;
      const q = z
        .object({ search: z.string().trim().max(60).regex(/^[\p{L}\p{N} .,&@'-]*$/u).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) })
        .safeParse(req.query);
      if (!q.success) {
        res.status(400).json({ error: 'Invalid customer search.' });
        return;
      }
      const integration = await activeErpIntegration(ctx.tenantId);
      const params = new URLSearchParams({ limit: String(q.data.limit), ...(q.data.search ? { search: q.data.search } : {}) });
      const { data } = await callAdapter<{ data: Array<{ id: string; name: string }> }>({ crmTenantId: ctx.tenantId, actor: ctx.uid, scope: 'customers:read', method: 'GET', path: `/erp/v1/customers?${params}` });
      const links = await db
        .select({ externalId: externalRecordMappings.externalId, localId: externalRecordMappings.localId })
        .from(externalRecordMappings)
        .where(and(eq(externalRecordMappings.tenantId, ctx.tenantId), eq(externalRecordMappings.integrationId, integration.id), eq(externalRecordMappings.externalEntity, ERP_CUSTOMER)));
      const linked = new Map(links.map((l) => [l.externalId, l.localId]));
      res.json({ customers: data.data.map((c) => ({ ...c, linkedAccountId: linked.get(c.id) ?? null })) });
    } catch (err) {
      sendErpError(res, err, 'Failed to search ERP customers.');
    }
  });

  // Create (or reuse) the ERP customer for a CRM account.
  router.post('/accounts/:id/erp-link', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'accounts:write')) return;
      const accountId = parseId(req.params['id']);
      if (!accountId) {
        res.status(400).json({ error: 'Invalid account id.' });
        return;
      }
      const body = z.object({ erpCustomerId: erpCode.optional() }).strict().safeParse(req.body ?? {});
      if (!body.success) {
        res.status(400).json({ error: 'Invalid link request.' });
        return;
      }
      // With erpCustomerId: link to that existing ERP customer. Without: create one in the ERP.
      const r = body.data.erpCustomerId
        ? await linkExistingCustomer(ctx, accountId, body.data.erpCustomerId)
        : await ensureCustomerLink(ctx, accountId);
      res.status(r.created ? 201 : 200).json({ created: r.created, erpCustomerId: r.mapping.externalId, mapping: r.mapping });
    } catch (err) {
      sendErpError(res, err, 'Failed to link the account to the ERP.');
    }
  });

  // Invoices and receivables from the ERP for a linked account (Customer 360 finance panel).
  router.get('/accounts/:id/erp-finance', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'accounts:read')) return;
      const accountId = parseId(req.params['id']);
      if (!accountId) {
        res.status(400).json({ error: 'Invalid account id.' });
        return;
      }
      const integration = await activeErpIntegration(ctx.tenantId);
      const account = await findActiveAccount(ctx.tenantId, accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const mapping = await findMapping(ctx.tenantId, integration.id, 'account', accountId, ERP_CUSTOMER);
      if (!mapping) {
        res.status(404).json({ error: 'This account is not linked to an ERP customer yet.', code: 'ERP_NOT_LINKED' });
        return;
      }
      const id = encodeURIComponent(mapping.externalId);
      const [ar, inv] = await Promise.all([
        callAdapter({ crmTenantId: ctx.tenantId, actor: ctx.uid, scope: 'invoices:read', method: 'GET', path: `/erp/v1/customers/${id}/ar-summary` }),
        callAdapter({ crmTenantId: ctx.tenantId, actor: ctx.uid, scope: 'invoices:read', method: 'GET', path: `/erp/v1/customers/${id}/invoices?limit=20` }),
      ]);
      res.json({ erpCustomerId: mapping.externalId, receivables: ar.data, invoices: inv.data.data });
    } catch (err) {
      sendErpError(res, err, 'Failed to load ERP finance data.');
    }
  });

  // Turn a won opportunity into an ERP sales order (links the account first if needed).
  router.post('/opportunities/:id/erp-sales-order', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'opportunities:write')) return;
      const oppId = parseId(req.params['id']);
      const parsed = salesOrderSchema.safeParse(req.body);
      if (!oppId || !parsed.success) {
        res.status(400).json({ error: 'Invalid sales order request.' });
        return;
      }
      const [opp] = await db
        .select()
        .from(opportunities)
        .where(and(eq(opportunities.id, oppId), eq(opportunities.tenantId, ctx.tenantId), isNull(opportunities.deletedAt)))
        .limit(1);
      if (!opp) {
        res.status(404).json({ error: 'Opportunity not found.' });
        return;
      }
      if (opp.status !== 'won') {
        res.status(409).json({ error: 'Only won opportunities can become ERP sales orders.', code: 'OPPORTUNITY_NOT_WON' });
        return;
      }
      const link = await ensureCustomerLink(ctx, opp.accountId);
      const existing = await findMapping(ctx.tenantId, link.integration.id, 'opportunity', oppId, ERP_SALES_ORDER);
      if (existing) {
        res.status(200).json({ created: false, erpSalesOrderId: existing.externalId, mapping: existing });
        return;
      }
      const { data } = await callAdapter<{ id: string; status: string; grandTotal: number; currency: string; docStatus: string }>({
        crmTenantId: ctx.tenantId,
        actor: ctx.uid,
        scope: 'sales-orders:write',
        method: 'POST',
        path: '/erp/v1/sales-orders',
        body: { customerId: link.mapping.externalId, deliveryDate: parsed.data.deliveryDate, submit: parsed.data.submit, lines: parsed.data.lines },
        idempotencyKey: idempotencyKey(ctx.tenantId, 'opportunity', oppId),
      });
      const mapping = await saveMapping({
        tenantId: ctx.tenantId,
        integrationId: link.integration.id,
        localEntity: 'opportunity',
        localId: oppId,
        externalEntity: ERP_SALES_ORDER,
        externalId: data.id,
      });
      await db.update(integrations).set({ lastSyncAt: new Date() }).where(eq(integrations.id, link.integration.id));
      await writeAuditLog(
        ctx,
        'erp.sales_order_created',
        'opportunity',
        oppId,
        `Created ERP sales order ${data.id} (${data.docStatus}, ${data.currency} ${data.grandTotal}) from opportunity "${opp.name}".`
      );
      res.status(201).json({ created: true, erpSalesOrderId: data.id, salesOrder: data, mapping });
    } catch (err) {
      sendErpError(res, err, 'Failed to create the ERP sales order.');
    }
  });
}
