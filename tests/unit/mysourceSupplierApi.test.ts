import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  readMySourceServiceSettings,
  verifyMySourceServiceToken,
  type MySourceServiceSettings,
} from '../../src/server/mysource/supplierApi.ts';

const settings: MySourceServiceSettings = {
  clientId: 'mysource-staging',
  signingKey: 'a-long-mysource-test-signing-key-at-least-32-chars',
  tenantMap: { 'org-demo-001': 42 },
};

function token(overrides: Record<string, unknown> = {}, key = settings.signingKey) {
  const now = 1_800_000_000;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: settings.clientId })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: settings.clientId,
    aud: 'mymark-mycure-api',
    sub: 'buyer-user-1',
    source_org_id: 'org-demo-001',
    crm_tenant_id: 42,
    scope: 'suppliers:read',
    iat: now,
    exp: now + 90,
    jti: 'event-id-12345678',
    ...overrides,
  })).toString('base64url');
  const signature = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
  return { value: `${header}.${payload}.${signature}`, now };
}

describe('MySource service identity configuration', () => {
  it('loads an operator-controlled one-to-one tenant map', () => {
    expect(readMySourceServiceSettings({
      MYSOURCE_CLIENT_ID: settings.clientId,
      MYSOURCE_CLIENT_SECRET: settings.signingKey,
      MYSOURCE_TENANT_MAP_JSON: '{"org-demo-001":42}',
    })).toEqual(settings);
  });

  it('rejects invalid or ambiguous tenant maps and short keys', () => {
    expect(() => readMySourceServiceSettings({
      MYSOURCE_CLIENT_ID: 'mysource',
      MYSOURCE_CLIENT_SECRET: 'short',
      MYSOURCE_TENANT_MAP_JSON: '{"org-demo-001":42}',
    })).toThrow(/at least 32/);
    expect(() => readMySourceServiceSettings({
      MYSOURCE_CLIENT_ID: 'mysource',
      MYSOURCE_CLIENT_SECRET: settings.signingKey,
      MYSOURCE_TENANT_MAP_JSON: '{"org-a":42,"org-b":42}',
    })).toThrow(/cannot assign one MyCuRe tenant/);
  });
});

describe('MySource service token verification', () => {
  it('accepts a fresh correctly signed supplier-read token for the mapped tenant', () => {
    const signed = token();
    const claims = verifyMySourceServiceToken(signed.value, settings, signed.now);
    expect(claims).toMatchObject({
      iss: settings.clientId,
      aud: 'mymark-mycure-api',
      source_org_id: 'org-demo-001',
      crm_tenant_id: 42,
      scope: 'suppliers:read',
    });
  });

  it('rejects invalid signatures, scope escalation, expired tokens and tenant substitution', () => {
    const signed = token();
    expect(verifyMySourceServiceToken(signed.value, settings, signed.now + 91)).toBeNull();
    expect(verifyMySourceServiceToken(token({ scope: 'accounts:write' }).value, settings, signed.now)).toBeNull();
    expect(verifyMySourceServiceToken(token({ crm_tenant_id: 43 }).value, settings, signed.now)).toBeNull();
    expect(verifyMySourceServiceToken(token({}, 'wrong-key-with-at-least-32-characters').value, settings, signed.now)).toBeNull();
  });

  it('rejects malformed and overlong token lifetimes', () => {
    const signed = token({ exp: 1_800_000_000 + 121 });
    expect(verifyMySourceServiceToken(signed.value, settings, signed.now)).toBeNull();
    expect(verifyMySourceServiceToken('not-a-jwt', settings, signed.now)).toBeNull();
  });
});
