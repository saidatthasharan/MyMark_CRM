/**
 * Read-only service API for MyMark Connect (the integration platform): /api/connect/v1/...
 *
 * Not behind Firebase auth: the caller is a service, so each request carries a short-lived HS256 token, in the
 * same format this CRM already uses towards the ERP adapter. The workspace comes from the token's tenant_id
 * through the operator-controlled CONNECT_TENANT_MAP; nothing in the URL can pick a different workspace.
 * Off unless all three settings are present. It never writes business data.
 *
 * Environment (names only; values live in the deployment's secret store, never in git):
 *   CONNECT_SIGNING_KEY   one or two comma-separated keys of at least 32 characters (two while rotating)
 *   CONNECT_CLIENT_ID     the caller's client id, e.g. "mymark-connect"
 *   CONNECT_TENANT_MAP    JSON object: CRM tenant id -> name used in tokens, e.g. {"12":"acme"}
 */
import { createHmac, timingSafeEqual } from 'crypto';
import type { Express, Request, Response } from 'express';
import { and, asc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { accounts, auditLogs, contacts, externalRecordMappings, integrations, leads, opportunities } from '../../db/schema.ts';

const AUDIENCE = 'mymark-crm-connect';
const MAX_TTL_SEC = 300;
const SKEW_SEC = 30;

export interface ConnectSettings { keys: string[]; clientId: string; tenants: Map<string, number> }

/** Read per request, so operators can rotate keys. Returns null when switched off; throws when half configured. */
export function readConnectSettings(env: NodeJS.ProcessEnv = process.env): ConnectSettings | null {
  const key = env['CONNECT_SIGNING_KEY'], clientId = env['CONNECT_CLIENT_ID'], rawMap = env['CONNECT_TENANT_MAP'];
  if (!key || !clientId || !rawMap) return null;
  const keys = key.split(',').map((k) => k.trim());
  if (keys.length > 2 || keys.some((k) => k.length < 32)) throw new Error('CONNECT_SIGNING_KEY needs one or two keys of at least 32 characters');
  const map = z.record(z.string().regex(/^[1-9]\d{0,9}$/), z.string().regex(/^[a-z0-9-]{1,63}$/)).parse(JSON.parse(rawMap));
  const tenants = new Map(Object.entries(map).map(([id, name]) => [name, Number(id)]));
  if (tenants.size !== Object.keys(map).length) throw new Error('CONNECT_TENANT_MAP gives two workspaces the same name');
  return { keys, clientId, tenants };
}

const header = z.object({ alg: z.literal('HS256'), kid: z.string() });
const claims = z.object({ iss: z.string(), aud: z.literal(AUDIENCE), tenant_id: z.string(), scope: z.string(), iat: z.number(), exp: z.number() });

/** The workspace and rights of a valid token, or null. The caller is never told which check failed. */
export function verifyConnectToken(s: ConnectSettings, authorization: string | undefined, now = Math.floor(Date.now() / 1000)): { tenantId: number; scopes: string[] } | null {
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(authorization ?? '');
  if (!m || m[0].length > 4096) return null;
  const given = Buffer.from(m[3], 'base64url');
  const signed = s.keys.map((k) => createHmac('sha256', k).update(`${m[1]}.${m[2]}`).digest()).filter((want) => want.length === given.length && timingSafeEqual(want, given)).length > 0;
  if (!signed) return null;
  try {
    const h = header.parse(JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')));
    const c = claims.parse(JSON.parse(Buffer.from(m[2], 'base64url').toString('utf8')));
    const tenantId = s.tenants.get(c.tenant_id);
    if (h.kid !== s.clientId || c.iss !== s.clientId || tenantId === undefined) return null;
    if (c.exp <= now - SKEW_SEC || c.iat > now + SKEW_SEC || c.exp - c.iat > MAX_TTL_SEC) return null;
    return { tenantId, scopes: c.scope.split(' ') };
  } catch {
    return null;
  }
}

type Row = { id: number; updatedAt: Date; deleted: boolean } & Record<string, unknown>;
const text = (v: string | null) => v?.trim() || null;

/** Listed fields only: notes, scores, custom fields and AI output never leave through this API. */
const readers: Record<string, (tenantId: number, after: number, limit: number) => Promise<Row[]>> = {
  accounts: async (t, after, limit) => {
    const rows = await db.select().from(accounts).where(and(eq(accounts.tenantId, t), gt(accounts.id, after))).orderBy(asc(accounts.id)).limit(limit);
    // The exact link this CRM stored when it created or linked the ERP customer.
    const links = await db
      .select({ accountId: externalRecordMappings.localId, erpId: externalRecordMappings.externalId })
      .from(externalRecordMappings)
      .innerJoin(integrations, and(eq(integrations.id, externalRecordMappings.integrationId), eq(integrations.tenantId, t), eq(integrations.productKey, 'erp_ops')))
      .where(and(eq(externalRecordMappings.tenantId, t), eq(externalRecordMappings.localEntity, 'account'), eq(externalRecordMappings.externalEntity, 'erpnext_customer')));
    const erp = new Map(links.map((l) => [l.accountId, l.erpId]));
    return rows.map((a) => ({
      id: a.id, updatedAt: a.updatedAt, deleted: a.deletedAt !== null, name: a.name, website: text(a.website), email: text(a.email), phone: text(a.phone),
      city: text(a.city), country: text(a.country), status: a.status, erpCustomerId: erp.get(a.id) ?? null,
    }));
  },
  contacts: async (t, after, limit) => {
    const rows = await db.select({ c: contacts, parentDeletedAt: accounts.deletedAt }).from(contacts).innerJoin(accounts, and(eq(accounts.id, contacts.accountId), eq(accounts.tenantId, t)))
      .where(and(eq(contacts.tenantId, t), gt(contacts.id, after))).orderBy(asc(contacts.id)).limit(limit);
    return rows.map(({ c, parentDeletedAt }) => ({
      id: c.id, updatedAt: c.updatedAt, deleted: c.deletedAt !== null || parentDeletedAt !== null, accountId: c.accountId, fullName: `${c.firstName} ${c.lastName}`.trim(),
      firstName: text(c.firstName), lastName: text(c.lastName), email: text(c.email), phone: text(c.phone), jobTitle: text(c.jobTitle),
    }));
  },
  leads: async (t, after, limit) => {
    const rows = await db.select().from(leads).where(and(eq(leads.tenantId, t), gt(leads.id, after))).orderBy(asc(leads.id)).limit(limit);
    return rows.map((l) => ({
      id: l.id, updatedAt: l.updatedAt, deleted: l.deletedAt !== null, fullName: `${l.firstName} ${l.lastName}`.trim(), companyName: text(l.companyName),
      email: text(l.email), phone: text(l.phone), source: l.source, status: l.status,
    }));
  },
  opportunities: async (t, after, limit) => {
    const rows = await db.select({ o: opportunities, parentDeletedAt: accounts.deletedAt }).from(opportunities).innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.tenantId, t)))
      .where(and(eq(opportunities.tenantId, t), gt(opportunities.id, after))).orderBy(asc(opportunities.id)).limit(limit);
    return rows.map(({ o, parentDeletedAt }) => ({
      id: o.id, updatedAt: o.updatedAt, deleted: o.deletedAt !== null || parentDeletedAt !== null, accountId: o.accountId, name: o.name, stage: o.stage,
      amount: o.amount, currency: o.currency, probability: o.probability, expectedCloseDate: text(o.expectedCloseDate),
    }));
  },
};

const query = z.strictObject({ after: z.coerce.number().int().min(0).max(2_147_483_647).default(0), limit: z.coerce.number().int().min(1).max(200).default(100) });

export function registerConnectApi(app: Express) {
  app.get('/api/connect/v1/:resource', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const settings = readConnectSettings();
      if (!settings) return void res.status(503).json({ error: 'The service API is not configured.' });
      const who = verifyConnectToken(settings, req.get('authorization'));
      if (!who) return void res.status(401).json({ error: 'Invalid service token.' });
      const resource = String(req.params['resource']);
      if (!Object.hasOwn(readers, resource)) return void res.status(404).json({ error: 'Not found.' });
      if (!who.scopes.includes(`${resource}:read`)) return void res.status(403).json({ error: 'The token does not include this right.' });
      const q = query.safeParse(req.query);
      if (!q.success) return void res.status(400).json({ error: 'after and limit must be whole numbers; limit is at most 200.' });
      const { after, limit } = q.data;
      const rows = await readers[resource](who.tenantId, after, limit + 1);
      const page = rows.slice(0, limit);
      // One audit row per read-through, not one per page.
      if (after === 0) await db.insert(auditLogs).values({ tenantId: who.tenantId, actorEmail: `service:${settings.clientId}`, action: 'connect.read', entityType: resource, summary: `MyMark Connect read ${resource}` });
      res.json({
        data: page.map((r) => (r.deleted ? { id: r.id, updatedAt: r.updatedAt.toISOString(), deleted: true } : { ...r, updatedAt: r.updatedAt.toISOString() })),
        next: rows.length > limit ? page[page.length - 1].id : null,
      });
    } catch (e) {
      console.error('Connect service API failed:', e instanceof Error ? e.name : 'unknown error');
      if (!res.headersSent) res.status(500).json({ error: 'The request could not be completed.' });
    }
  });
}
