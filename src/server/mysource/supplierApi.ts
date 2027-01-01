import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { accounts, contacts, integrations } from '../../db/schema.ts';

const TOKEN_AUDIENCE = 'mymark-mycure-api';
const MAX_TOKEN_TTL_SECONDS = 120;

interface ServiceClaims {
  iss: string;
  aud: string;
  sub: string;
  source_org_id: string;
  crm_tenant_id: number;
  scope: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface MySourceServiceSettings {
  clientId: string;
  signingKey: string;
  tenantMap: Record<string, number>;
}

export function readMySourceServiceSettings(env: NodeJS.ProcessEnv = process.env): MySourceServiceSettings | null {
  const clientId = env['MYSOURCE_CLIENT_ID']?.trim();
  const signingKey = env['MYSOURCE_CLIENT_SECRET']?.trim();
  const rawMap = env['MYSOURCE_TENANT_MAP_JSON']?.trim();
  if (!clientId || !signingKey || !rawMap) return null;
  if (signingKey.length < 32) throw new Error('MYSOURCE_CLIENT_SECRET must contain at least 32 characters.');
  let parsed: unknown;
  try { parsed = JSON.parse(rawMap); }
  catch { throw new Error('MYSOURCE_TENANT_MAP_JSON must be valid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('MYSOURCE_TENANT_MAP_JSON must be a JSON object.');
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (!entries.length || entries.some(([orgId, tenantId]) =>
    !/^[a-zA-Z0-9-]{1,80}$/.test(orgId) || typeof tenantId !== 'number' || !Number.isSafeInteger(tenantId) || tenantId <= 0
  )) {
    throw new Error('MYSOURCE_TENANT_MAP_JSON must map MySource organisation IDs to positive MyCuRe tenant IDs.');
  }
  const tenantIds = entries.map(([, tenantId]) => Number(tenantId));
  if (new Set(tenantIds).size !== tenantIds.length) {
    throw new Error('MYSOURCE_TENANT_MAP_JSON cannot assign one MyCuRe tenant to multiple MySource organisations.');
  }
  return { clientId, signingKey, tenantMap: Object.fromEntries(entries.map(([k, v]) => [k, Number(v)])) };
}

const decodeSegment = (value: string): unknown => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));

export function verifyMySourceServiceToken(
  token: string | undefined,
  settings: MySourceServiceSettings,
  nowSec = Math.floor(Date.now() / 1000),
): ServiceClaims | null {
  if (!token || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) return null;
  try {
    const header = decodeSegment(headerPart) as Record<string, unknown>;
    const claims = decodeSegment(payloadPart) as Partial<ServiceClaims>;
    if (header.alg !== 'HS256' || header.typ !== 'JWT' || header.kid !== settings.clientId) return null;
    const expected = createHmac('sha256', settings.signingKey).update(`${headerPart}.${payloadPart}`).digest();
    const actual = Buffer.from(signaturePart, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    if (claims.iss !== settings.clientId || claims.aud !== TOKEN_AUDIENCE || claims.scope !== 'suppliers:read') return null;
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 200) return null;
    if (typeof claims.source_org_id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(claims.source_org_id)) return null;
    if (!Number.isSafeInteger(claims.crm_tenant_id) || Number(claims.crm_tenant_id) <= 0) return null;
    if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)) return null;
    if (claims.iat! > nowSec + 30 || claims.exp! <= nowSec || claims.exp! <= claims.iat!) return null;
    if (claims.exp! - claims.iat! > MAX_TOKEN_TTL_SECONDS) return null;
    if (typeof claims.jti !== 'string' || claims.jti.length < 8 || claims.jti.length > 100) return null;
    if (settings.tenantMap[claims.source_org_id] !== claims.crm_tenant_id) return null;
    return claims as ServiceClaims;
  } catch {
    return null;
  }
}

function bearer(req: Request): string | undefined {
  const header = req.header('authorization');
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
}

function authenticate(req: Request, res: Response): ServiceClaims | null {
  let settings: MySourceServiceSettings | null;
  try { settings = readMySourceServiceSettings(); }
  catch (error) {
    console.error('MySource service configuration is invalid:', error);
    res.status(503).json({ error: 'MySource supplier API is not configured.' });
    return null;
  }
  if (!settings) {
    res.status(503).json({ error: 'MySource supplier API is not configured.' });
    return null;
  }
  const claims = verifyMySourceServiceToken(bearer(req), settings);
  if (!claims) {
    res.status(401).json({ error: 'A valid MySource service token is required.' });
    return null;
  }
  return claims;
}

const listQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();

const supplierFilter = sql`${accounts.customFields}->>'mymark_relationship_type' = 'supplier'`;

async function mySourceIntegrationEnabled(tenantId: number): Promise<boolean> {
  const [row] = await db.select({ status: integrations.status }).from(integrations).where(and(
    eq(integrations.tenantId, tenantId),
    eq(integrations.productKey, 'procure_iq'),
  )).limit(1);
  return Boolean(row && row.status !== 'disconnected');
}

export function registerMySourceSupplierApi(app: Express) {
  app.get('/api/integrations/mysource/v1/suppliers', async (req, res) => {
    const claims = authenticate(req, res);
    if (!claims) return;
    if (!await mySourceIntegrationEnabled(claims.crm_tenant_id)) {
      res.status(403).json({ error: 'MySource integration is not enabled for this MyCuRe workspace.' });
      return;
    }
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid supplier search parameters.' });
      return;
    }
    try {
      const { search, limit, offset } = parsed.data;
      const filters = [
        eq(accounts.tenantId, claims.crm_tenant_id),
        isNull(accounts.deletedAt),
        supplierFilter,
        ...(search ? [or(ilike(accounts.name, `%${search}%`), ilike(accounts.email, `%${search}%`))!] : []),
      ];
      const rows = await db.select({
        id: accounts.id,
        name: accounts.name,
        industry: accounts.industry,
        website: accounts.website,
        email: accounts.email,
        phone: accounts.phone,
        city: accounts.city,
        country: accounts.country,
        status: accounts.status,
        updatedAt: accounts.updatedAt,
      }).from(accounts).where(and(...filters)).orderBy(desc(accounts.updatedAt)).limit(limit).offset(offset);
      res.json({
        suppliers: rows.map((row) => ({ ...row, id: String(row.id), updatedAt: row.updatedAt.toISOString() })),
        limit,
        offset,
      });
    } catch (error) {
      console.error('MySource supplier list failed:', error);
      res.status(500).json({ error: 'Unable to retrieve supplier records.' });
    }
  });

  app.get('/api/integrations/mysource/v1/suppliers/:id', async (req, res) => {
    const claims = authenticate(req, res);
    if (!claims) return;
    if (!await mySourceIntegrationEnabled(claims.crm_tenant_id)) {
      res.status(403).json({ error: 'MySource integration is not enabled for this MyCuRe workspace.' });
      return;
    }
    const id = Number(req.params['id']);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid supplier ID.' });
      return;
    }
    try {
      const [supplier] = await db.select({
        id: accounts.id,
        name: accounts.name,
        industry: accounts.industry,
        website: accounts.website,
        email: accounts.email,
        phone: accounts.phone,
        city: accounts.city,
        country: accounts.country,
        status: accounts.status,
        updatedAt: accounts.updatedAt,
      }).from(accounts).where(and(
        eq(accounts.id, id),
        eq(accounts.tenantId, claims.crm_tenant_id),
        isNull(accounts.deletedAt),
        supplierFilter,
      )).limit(1);
      if (!supplier) {
        res.status(404).json({ error: 'Supplier not found.' });
        return;
      }
      const supplierContacts = await db.select({
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        phone: contacts.phone,
        jobTitle: contacts.jobTitle,
        department: contacts.department,
        isPrimary: contacts.isPrimary,
      }).from(contacts).where(and(
        eq(contacts.tenantId, claims.crm_tenant_id),
        eq(contacts.accountId, id),
        isNull(contacts.deletedAt),
      ));
      res.json({
        supplier: {
          ...supplier,
          id: String(supplier.id),
          updatedAt: supplier.updatedAt.toISOString(),
          contacts: supplierContacts.map((contact) => ({ ...contact, id: String(contact.id) })),
        },
      });
    } catch (error) {
      console.error('MySource supplier detail failed:', error);
      res.status(500).json({ error: 'Unable to retrieve supplier record.' });
    }
  });
}
