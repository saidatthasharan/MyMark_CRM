/**
 * Client for the MyMark ERP adapter (MyResoPlan / ERPNext behind it).
 *
 * MyCuRe never talks to ERPNext directly: every ERP call goes to the adapter's versioned API
 * (/erp/v1/...) with a short-lived service token. The adapter resolves the ERPNext site from the
 * token's tenant_id, so which ERP tenant a CRM workspace maps to is decided HERE, from operator
 * configuration — never from anything a workspace user can edit (otherwise one workspace could
 * point itself at another company's ERP data).
 *
 * Environment (names only; values live in the deployment's secret store, never in git):
 *   ERP_ADAPTER_URL           base URL of the adapter, e.g. https://erp-adapter.internal
 *   ERP_ADAPTER_CLIENT_ID     this product's client id at the adapter (e.g. "mycure")
 *   ERP_ADAPTER_SIGNING_KEY   HS256 key shared with the adapter for this client
 *   ERP_ADAPTER_TENANT_MAP    JSON object: CRM tenant id -> adapter tenant id, e.g. {"12":"tenant-a"}
 *   ERP_IDEMPOTENCY_PREFIX    optional, default "mycure": unique per CRM installation/database so two
 *                             installations never produce the same Idempotency-Key at the adapter
 */
import { createHmac, randomUUID } from 'crypto';

export class ErpIntegrationError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
    readonly retryAfterSec?: number
  ) {
    super(message);
  }
}

interface AdapterSettings {
  baseUrl: string;
  clientId: string;
  signingKey: string;
  tenantMap: Record<string, string>;
}

/** Read lazily so operators can rotate values without code changes (and tests can set them). */
export function readAdapterSettings(env: NodeJS.ProcessEnv = process.env): AdapterSettings | null {
  const baseUrl = env['ERP_ADAPTER_URL'];
  const clientId = env['ERP_ADAPTER_CLIENT_ID'];
  const signingKey = env['ERP_ADAPTER_SIGNING_KEY'];
  const rawMap = env['ERP_ADAPTER_TENANT_MAP'];
  if (!baseUrl || !clientId || !signingKey || !rawMap) return null;
  let tenantMap: Record<string, string>;
  try {
    tenantMap = JSON.parse(rawMap);
  } catch {
    throw new Error('ERP_ADAPTER_TENANT_MAP is not valid JSON');
  }
  const values = Object.values(tenantMap);
  if (values.some((v) => typeof v !== 'string' || !/^[a-z0-9-]{1,63}$/.test(v))) {
    throw new Error('ERP_ADAPTER_TENANT_MAP values must be adapter tenant ids');
  }
  // One ERP tenant may belong to exactly one CRM workspace; a duplicate would merge two customers' data.
  if (new Set(values).size !== values.length) throw new Error('ERP_ADAPTER_TENANT_MAP maps one ERP tenant to two CRM workspaces');
  return { baseUrl: baseUrl.replace(/\/+$/, ''), clientId, signingKey, tenantMap };
}

/** Stable Idempotency-Key for creating the ERP twin of one CRM record. */
export function idempotencyKey(crmTenantId: number, entity: string, localId: number, env: NodeJS.ProcessEnv = process.env): string {
  const prefix = env['ERP_IDEMPOTENCY_PREFIX'] || 'mycure';
  if (!/^[A-Za-z0-9._:-]{1,40}$/.test(prefix)) throw new Error('ERP_IDEMPOTENCY_PREFIX has invalid characters');
  return `${prefix}-t${crmTenantId}-${entity}-${localId}`;
}

/** Adapter tenant id for a CRM workspace, or null when operators have not connected it. */
export function erpTenantFor(crmTenantId: number, settings = readAdapterSettings()): string | null {
  return settings?.tenantMap[String(crmTenantId)] ?? null;
}

/** CRM workspace that owns an adapter tenant (used for inbound events). */
export function crmTenantFor(erpTenantId: string, settings = readAdapterSettings()): number | null {
  if (!settings) return null;
  const hit = Object.entries(settings.tenantMap).find(([, v]) => v === erpTenantId);
  return hit ? Number(hit[0]) : null;
}

const b64url = (b: Buffer) => b.toString('base64url');

export function mintServiceToken(s: AdapterSettings, erpTenant: string, scope: string, subject: string, ttlSec = 60): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: s.clientId })));
  const body = b64url(
    Buffer.from(
      JSON.stringify({ iss: s.clientId, aud: 'mymark-erp-adapter', tenant_id: erpTenant, scope, sub: subject, iat: now, exp: now + ttlSec, jti: randomUUID() })
    )
  );
  const sig = b64url(createHmac('sha256', s.signingKey).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

export interface AdapterCall {
  crmTenantId: number;
  actor: string; // CRM user uid, recorded in the adapter's audit log
  scope: string;
  method: 'GET' | 'POST';
  path: string; // e.g. /erp/v1/customers
  body?: unknown;
  idempotencyKey?: string;
}

/** Calls the adapter for ONE CRM workspace. Adapter errors are translated into CRM-facing errors. */
export async function callAdapter<T = any>(call: AdapterCall): Promise<{ status: number; data: T; replayed: boolean }> {
  const s = readAdapterSettings();
  if (!s) throw new ErpIntegrationError(503, 'ERP_NOT_CONFIGURED', 'The ERP integration is not configured on this server.');
  const erpTenant = erpTenantFor(call.crmTenantId, s);
  if (!erpTenant) throw new ErpIntegrationError(409, 'ERP_NOT_CONNECTED', 'This workspace is not connected to a MyResoPlan ERP tenant.');

  let res: Response;
  try {
    res = await fetch(s.baseUrl + call.path, {
      method: call.method,
      headers: {
        Authorization: `Bearer ${mintServiceToken(s, erpTenant, call.scope, call.actor)}`,
        Accept: 'application/json',
        ...(call.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(call.idempotencyKey ? { 'Idempotency-Key': call.idempotencyKey } : {}),
      },
      body: call.body !== undefined ? JSON.stringify(call.body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ErpIntegrationError(503, 'ERP_UNAVAILABLE', 'The ERP service is not reachable right now. Please retry.');
  }
  let json: any = undefined;
  try {
    json = await res.json();
  } catch {
    json = undefined;
  }
  if (res.ok) return { status: res.status, data: json as T, replayed: res.headers.get('idempotent-replayed') === 'true' };

  const code: string = json?.error?.code ?? 'ERP_ERROR';
  const message: string = json?.error?.message ?? 'The ERP request failed.';
  if (res.status === 404) throw new ErpIntegrationError(404, 'ERP_NOT_FOUND', 'The record was not found in the ERP.');
  if (res.status === 422 || res.status === 400) throw new ErpIntegrationError(422, code, message);
  if (res.status === 409) throw new ErpIntegrationError(409, code, message);
  if (res.status === 429 || res.status === 503 || res.status === 504) {
    const ra = Number(res.headers.get('retry-after')) || undefined;
    throw new ErpIntegrationError(503, 'ERP_BUSY', 'The ERP service is busy. Please retry shortly.', ra);
  }
  // 401/403 here mean the server-to-server trust is misconfigured — an operator problem, not the user's.
  if (res.status === 401 || res.status === 403) {
    console.error(`ERP adapter refused MyCuRe's credentials (${res.status} ${code}) for CRM tenant ${call.crmTenantId}`);
    throw new ErpIntegrationError(502, 'ERP_INTEGRATION_MISCONFIGURED', 'The ERP integration is misconfigured. Contact your MyMark administrator.');
  }
  throw new ErpIntegrationError(502, 'ERP_ERROR', 'The ERP request failed.');
}
