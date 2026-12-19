import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import { crmTenantFor, erpTenantFor, mintServiceToken, readAdapterSettings } from '../../src/server/erp/adapterClient.ts';
import { verifyEventSignature } from '../../src/server/erp/erpEvents.ts';

const env = (map: object) => ({
  ERP_ADAPTER_URL: 'http://adapter.test/',
  ERP_ADAPTER_CLIENT_ID: 'mycure',
  ERP_ADAPTER_SIGNING_KEY: 'unit-test-key-not-real',
  ERP_ADAPTER_TENANT_MAP: JSON.stringify(map),
});

describe('ERP adapter client configuration', () => {
  it('is disabled when any setting is missing', () => {
    expect(readAdapterSettings({})).toBeNull();
    expect(readAdapterSettings({ ...env({}), ERP_ADAPTER_SIGNING_KEY: '' })).toBeNull();
  });

  it('maps CRM workspaces to ERP tenants one-to-one, both directions', () => {
    const s = readAdapterSettings(env({ 7: 'tenant-a', 9: 'tenant-b' }))!;
    expect(s.baseUrl).toBe('http://adapter.test');
    expect(erpTenantFor(7, s)).toBe('tenant-a');
    expect(erpTenantFor(8, s)).toBeNull();
    expect(crmTenantFor('tenant-b', s)).toBe(9);
    expect(crmTenantFor('tenant-z', s)).toBeNull();
  });

  it('refuses a map that gives one ERP tenant to two workspaces, or bad tenant ids', () => {
    expect(() => readAdapterSettings(env({ 1: 'tenant-a', 2: 'tenant-a' }))).toThrow(/two CRM workspaces/);
    expect(() => readAdapterSettings(env({ 1: '../etc' }))).toThrow(/adapter tenant ids/);
    expect(() => readAdapterSettings({ ...env({}), ERP_ADAPTER_TENANT_MAP: '{oops' })).toThrow(/not valid JSON/);
  });
});

describe('service token', () => {
  it('is an HS256 JWT with the adapter audience, tenant, scope and a short lifetime', () => {
    const s = readAdapterSettings(env({ 1: 'tenant-a' }))!;
    const token = mintServiceToken(s, 'tenant-a', 'customers:write', 'uid-1');
    const [h, p, sig] = token.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT', kid: 'mycure' });
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(claims).toMatchObject({ iss: 'mycure', aud: 'mymark-erp-adapter', tenant_id: 'tenant-a', scope: 'customers:write', sub: 'uid-1' });
    expect(claims.exp - claims.iat).toBe(60);
    expect(sig).toBe(createHmac('sha256', 'unit-test-key-not-real').update(`${h}.${p}`).digest('base64url'));
  });
});

describe('inbound event signature', () => {
  const secret = 'events-key';
  const body = Buffer.from('{"id":"x"}');
  const now = 1_800_000_000;
  const sign = (ts: number, b: Buffer = body) => 'v1=' + createHmac('sha256', secret).update(`${ts}.`).update(b).digest('hex');

  it('accepts a fresh, correctly signed delivery', () => {
    expect(verifyEventSignature(secret, String(now), body, sign(now), now)).toBe(true);
  });
  it('rejects tampered bodies, wrong keys, stale or future timestamps and missing headers', () => {
    expect(verifyEventSignature(secret, String(now), Buffer.from('{"id":"y"}'), sign(now), now)).toBe(false);
    expect(verifyEventSignature('other', String(now), body, sign(now), now)).toBe(false);
    expect(verifyEventSignature(secret, String(now - 301), body, sign(now - 301), now)).toBe(false);
    expect(verifyEventSignature(secret, String(now + 301), body, sign(now + 301), now)).toBe(false);
    expect(verifyEventSignature(secret, undefined, body, sign(now), now)).toBe(false);
    expect(verifyEventSignature(secret, String(now), body, undefined, now)).toBe(false);
  });
});
