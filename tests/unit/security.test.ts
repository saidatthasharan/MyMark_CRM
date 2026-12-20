/**
 * Audit findings C-03 (security headers, rate limits) and C-04 (token revocation check). No database needed.
 */
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const verifyIdToken = vi.fn();
vi.mock('../../src/lib/firebase-admin.ts', () => ({ adminAuth: { verifyIdToken: (...a: unknown[]) => verifyIdToken(...a) } }));

const { requireAuth } = await import('../../src/middleware/auth.ts');
const { contentSecurityPolicy, rateLimit, securityHeaders, ipRateLimit, erpEventsRateLimit, DEFAULT_LIMITS } = await import('../../src/server/security.ts');

const firebaseError = (code: string) => Object.assign(new Error(`Firebase: ${code}`), { code });

describe('CS1 token revocation (C-04)', () => {
  const app = express();
  app.get('/p', requireAuth, (req, res) => res.json({ uid: (req as { user?: { uid: string } }).user?.uid }));

  it('asks Firebase to check revocation, and accepts a valid token', async () => {
    verifyIdToken.mockResolvedValueOnce({ uid: 'u1' });
    const r = await request(app).get('/p').set('Authorization', 'Bearer good');
    expect(r.status).toBe(200);
    expect(r.body.uid).toBe('u1');
    expect(verifyIdToken).toHaveBeenLastCalledWith('good', true);
  });

  it('refuses a revoked token and a disabled user with 401, and never logs the token', async () => {
    const logged: unknown[][] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logged.push(a));
    verifyIdToken.mockRejectedValueOnce(firebaseError('auth/id-token-revoked'));
    const revoked = await request(app).get('/p').set('Authorization', 'Bearer secret-token-value-1');
    verifyIdToken.mockRejectedValueOnce(firebaseError('auth/user-disabled'));
    const disabled = await request(app).get('/p').set('Authorization', 'Bearer secret-token-value-2');
    verifyIdToken.mockRejectedValueOnce(new Error('bad signature'));
    const invalid = await request(app).get('/p').set('Authorization', 'Bearer secret-token-value-3');
    spy.mockRestore();
    expect([revoked.status, disabled.status, invalid.status]).toEqual([401, 401, 401]);
    expect(revoked.body.error).toMatch(/revoked/);
    expect(disabled.body.error).toMatch(/disabled/);
    expect(invalid.body.error).toBe('Unauthorized: Invalid token');
    expect(JSON.stringify(logged)).not.toMatch(/secret-token-value/);
    expect(logged.map((l) => l[1])).toEqual(['auth/id-token-revoked', 'auth/user-disabled', 'unknown error']);
  });
});

describe('CS2/CS3 security headers (C-03)', () => {
  const build = (production: boolean, cspMode: 'report-only' | 'enforce' = 'report-only') => {
    const app = express();
    app.use(securityHeaders({ production, authDomain: 'example-app.firebaseapp.com', cspMode }));
    app.get('/x', (_req, res) => res.send('ok'));
    return app;
  };

  it('sets the base headers on every response', async () => {
    const r = await request(build(false)).get('/x');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    expect(r.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
  });

  it('adds HSTS and the CSP only in production; report-only unless enforce is chosen', async () => {
    const dev = await request(build(false)).get('/x');
    expect(dev.headers['strict-transport-security']).toBeUndefined();
    expect(dev.headers['content-security-policy']).toBeUndefined();
    expect(dev.headers['content-security-policy-report-only']).toBeUndefined();
    const prod = await request(build(true)).get('/x');
    expect(prod.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(prod.headers['content-security-policy-report-only']).toBe(contentSecurityPolicy('example-app.firebaseapp.com'));
    expect(prod.headers['content-security-policy']).toBeUndefined();
    const enforced = await request(build(true, 'enforce')).get('/x');
    expect(enforced.headers['content-security-policy']).toBe(contentSecurityPolicy('example-app.firebaseapp.com'));
  });

  it('the CSP is exactly the expected list', () => {
    expect(contentSecurityPolicy('example-app.firebaseapp.com')).toBe(
      "default-src 'self'; script-src 'self' https://apis.google.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; " +
        "img-src 'self' data:; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com; " +
        "frame-src https://example-app.firebaseapp.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"
    );
  });
});

describe('CS4 rate limits (C-03)', () => {
  it('gives 429 with Retry-After over the limit, and resets after the window', async () => {
    let t = 1_000_000;
    const app = express();
    app.use(rateLimit({ name: 't', limit: 3, windowMs: 60_000, key: () => 'k', now: () => t }));
    app.get('/x', (_req, res) => res.send('ok'));
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await request(app).get('/x')).status);
    expect(codes).toEqual([200, 200, 200, 429]);
    t += 30_000;
    const r = await request(app).get('/x');
    expect(r.status).toBe(429);
    expect(r.headers['retry-after']).toBe('30');
    t += 30_001;
    expect((await request(app).get('/x')).status).toBe(200);
  });

  it('keeps separate buckets per key', async () => {
    const app = express();
    app.use(rateLimit({ name: 't', limit: 1, windowMs: 60_000, key: (req) => String(req.query['u']) }));
    app.get('/x', (_req, res) => res.send('ok'));
    expect((await request(app).get('/x?u=a')).status).toBe(200);
    expect((await request(app).get('/x?u=a')).status).toBe(429);
    expect((await request(app).get('/x?u=b')).status).toBe(200);
  });

  it('per-IP limit: /api/* counted, /api/health and the ERP receiver are not; the receiver has its own limit', async () => {
    vi.stubEnv('CRM_RATE_LIMIT_IP_PER_MIN', '2');
    vi.stubEnv('CRM_RATE_LIMIT_ERP_EVENTS_PER_MIN', '1');
    const app = express();
    app.use(ipRateLimit());
    app.use(erpEventsRateLimit());
    app.use((_req, res) => res.send('ok'));
    vi.unstubAllEnvs();
    const s = async (m: 'get' | 'post', p: string) => (await request(app)[m](p)).status;
    expect([await s('get', '/api/v1/a'), await s('get', '/api/v1/b'), await s('get', '/api/v1/c')]).toEqual([200, 200, 429]);
    for (let i = 0; i < 5; i++) expect(await s('get', '/api/health')).toBe(200);
    expect(await s('get', '/index.html')).toBe(200);
    expect([await s('post', '/api/integrations/erp/events'), await s('post', '/api/integrations/erp/events')]).toEqual([200, 429]);
    expect(DEFAULT_LIMITS).toEqual({ ipPerMinute: 600, userPerMinute: 300, erpEventsPerMinute: 600 });
  });
});
