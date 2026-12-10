/**
 * P0 release gate — server-side role enforcement (Issue #1).
 * Calls the API directly (as an attacker would), not through the UI.
 */
import fs from 'fs';
import path from 'path';
import supertest from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_ROLE_DEFINITIONS } from '../../src/server/permissions.ts';
import { addMember, as, buildApp, integrationEnabled, onboard, resetDatabase, sql, type App } from './helpers.ts';

const ROUTES_FILE = path.resolve(__dirname, '../../src/server/crmRoutes.ts');
const PUBLIC_AFTER_LOGIN = new Set(['GET /bootstrap', 'POST /onboarding']);

describe('every protected endpoint declares a permission', () => {
  it('each crmRouter handler (except bootstrap/onboarding) calls requirePermission first', () => {
    const src = fs.readFileSync(ROUTES_FILE, 'utf8');
    const matches = [...src.matchAll(/crmRouter\.(get|post|patch|put|delete)\('([^']+)'/g)];
    expect(matches.length).toBeGreaterThan(30);
    const missing: string[] = [];
    matches.forEach((m, i) => {
      const key = `${m[1].toUpperCase()} ${m[2]}`;
      const body = src.slice(m.index!, matches[i + 1]?.index ?? src.length);
      if (PUBLIC_AFTER_LOGIN.has(key)) return;
      const ctxAt = body.indexOf('if (!ctx) return;');
      const permAt = body.indexOf('requirePermission(ctx, res,');
      // The check must exist and come before any database work beyond loading the caller.
      if (ctxAt < 0 || permAt < 0 || permAt - ctxAt > 120) missing.push(key);
    });
    expect(missing).toEqual([]);
  });

  it('system role definitions only grant known, least-privilege permissions', () => {
    const viewer = SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === 'viewer')!;
    expect(viewer.permissions.every((p) => p.endsWith(':read'))).toBe(true);
    for (const slug of ['manager', 'rep']) {
      const role = SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === slug)!;
      for (const admin of ['workflows:manage', 'integrations:manage', 'workspace:manage', 'governance:manage', 'audit:read']) {
        expect(role.permissions).not.toContain(admin);
      }
    }
  });
});

describe.skipIf(!integrationEnabled)('role enforcement through the API', () => {
  let app: App;
  let tenant: number;
  let accountId: number;
  let contactId: number;
  let leadId: number;
  let oppId: number;
  let commitmentId: number;
  let taskId: number;
  let memoryId: number;
  let workflowId: number;
  let integrationId: number;

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenant = await onboard(app, 'olivia', 'Orbit Industries');
    await addMember(app, 'adam', tenant, 'admin');
    await addMember(app, 'maya', tenant, 'manager');
    await addMember(app, 'raj', tenant, 'rep');
    await addMember(app, 'vera', tenant, 'viewer');
    const one = async (q: string) => (await sql<{ id: number }>(q, [tenant]))[0].id;
    accountId = await one('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    contactId = await one('SELECT id FROM contacts WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    leadId = await one('SELECT id FROM leads WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    oppId = await one('SELECT id FROM opportunities WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    commitmentId = await one('SELECT id FROM commitments WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    taskId = await one('SELECT id FROM tasks WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    memoryId = await one('SELECT id FROM customer_memories WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    workflowId = await one('SELECT id FROM workflows WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    integrationId = await one('SELECT id FROM integrations WHERE tenant_id = $1 ORDER BY id LIMIT 1');
    void contactId;
  });

  it('rejects missing and invalid tokens with 401', async () => {
    expect((await supertest(app).get('/api/v1/accounts')).status).toBe(401);
    expect((await supertest(app).get('/api/v1/accounts').set('Authorization', 'Bearer not-a-token')).status).toBe(401);
    expect((await supertest(app).patch('/api/v1/workspace').send({ name: 'x' })).status).toBe(401);
  });

  it('a user with no role gets no access', async () => {
    await as(app, 'nobody').get('/api/v1/bootstrap'); // creates the user with their own (empty) workspace
    await sql("UPDATE users SET tenant_id = $1, role_id = NULL WHERE uid = 'nobody'", [tenant]);
    const res = await as(app, 'nobody').get('/api/v1/accounts');
    expect(res.status).toBe(403);
  });

  // Each write is checked against the role that may and may not perform it.
  const writes = () => [
    { name: 'create account', perm: 'accounts:write', call: (u: string) => as(app, u).post('/api/v1/accounts', { name: `Acct ${u} ${Date.now()}` }) },
    { name: 'update account', perm: 'accounts:write', call: (u: string) => as(app, u).patch(`/api/v1/accounts/${accountId}`, { city: 'Pune' }) },
    { name: 'add contact', perm: 'contacts:write', call: (u: string) => as(app, u).post(`/api/v1/accounts/${accountId}/contacts`, { firstName: 'Test', lastName: u }) },
    { name: 'log interaction', perm: 'interactions:write', call: (u: string) => as(app, u).post(`/api/v1/accounts/${accountId}/interactions`, { subject: 'Check-in', rawContent: 'Short catch-up call.', autoExtractIntelligence: false }) },
    { name: 'add memory', perm: 'memories:write', call: (u: string) => as(app, u).post(`/api/v1/accounts/${accountId}/memories`, { memoryType: 'user_opinion', category: 'preference', content: 'Prefers email', sourceRef: 'Rep note' }) },
    { name: 'edit memory', perm: 'memories:write', call: (u: string) => as(app, u).patch(`/api/v1/memories/${memoryId}`, { verified: true }) },
    { name: 'create lead', perm: 'leads:write', call: (u: string) => as(app, u).post('/api/v1/leads', { firstName: 'L', lastName: u, companyName: `Lead Co ${u}` }) },
    { name: 'update lead', perm: 'leads:write', call: (u: string) => as(app, u).patch(`/api/v1/leads/${leadId}`, { fitScore: 80 }) },
    { name: 'create deal', perm: 'opportunities:write', call: (u: string) => as(app, u).post('/api/v1/opportunities', { accountId, name: `Deal ${u}`, amount: '1000' }) },
    { name: 'update deal', perm: 'opportunities:write', call: (u: string) => as(app, u).patch(`/api/v1/opportunities/${oppId}`, { probability: 55 }) },
    { name: 'create commitment', perm: 'commitments:write', call: (u: string) => as(app, u).post('/api/v1/commitments', { accountId, title: `Promise ${u}`, dueDate: '2027-01-01' }) },
    { name: 'update commitment', perm: 'commitments:write', call: (u: string) => as(app, u).patch(`/api/v1/commitments/${commitmentId}`, { status: 'at_risk' }) },
    { name: 'create task', perm: 'tasks:write', call: (u: string) => as(app, u).post('/api/v1/tasks', { title: `Task ${u}`, dueDate: '2027-01-01' }) },
    { name: 'update task', perm: 'tasks:write', call: (u: string) => as(app, u).patch(`/api/v1/tasks/${taskId}`, { priority: 'high' }) },
    { name: 'change workspace settings', perm: 'workspace:manage', call: (u: string) => as(app, u).patch('/api/v1/workspace', { name: 'Orbit Industries' }) },
    { name: 'toggle workflow', perm: 'workflows:manage', call: (u: string) => as(app, u).patch(`/api/v1/workflows/${workflowId}`, { requiresApproval: true }) },
    { name: 'configure integration', perm: 'integrations:manage', call: (u: string) => as(app, u).patch(`/api/v1/integrations/${integrationId}`, { status: 'disconnected' }) },
    { name: 'view governance & audit log', perm: 'audit:read', call: (u: string) => as(app, u).get('/api/v1/governance') },
  ];

  const users: Record<string, string> = { owner: 'olivia', admin: 'adam', manager: 'maya', rep: 'raj', viewer: 'vera' };

  for (const role of SYSTEM_ROLE_DEFINITIONS) {
    it(`${role.slug}: allowed actions succeed and everything else is refused with 403`, async () => {
      const uid = users[role.slug];
      const problems: string[] = [];
      for (const w of writes()) {
        const res = await w.call(uid);
        const allowed = (role.permissions as string[]).includes(w.perm);
        if (allowed && (res.status === 403 || res.status >= 500)) problems.push(`${w.name}: expected success, got ${res.status}`);
        if (!allowed && (res.status !== 403 || res.body.requiredPermission !== w.perm)) {
          problems.push(`${w.name}: expected 403 (${w.perm}), got ${res.status}`);
        }
      }
      expect(problems).toEqual([]);
    });
  }

  it('every role can still read the CRM (accounts, leads, deals, dashboard, search, Customer 360, AI briefing)', async () => {
    for (const uid of Object.values(users)) {
      const a = as(app, uid);
      for (const url of [
        '/api/v1/accounts',
        `/api/v1/accounts/${accountId}`,
        '/api/v1/leads',
        '/api/v1/opportunities',
        '/api/v1/commitments',
        '/api/v1/tasks',
        '/api/v1/dashboard',
        '/api/v1/search?q=Orbit',
        '/api/v1/workflows',
        '/api/v1/integrations',
        '/api/v1/ai/briefing',
      ]) {
        const res = await a.get(url);
        expect(res.status, `${uid} GET ${url}`).toBe(200);
      }
    }
  });

  it('a rep calling admin APIs directly changes nothing', async () => {
    const before = await sql('SELECT name FROM tenants WHERE id = $1', [tenant]);
    const wfBefore = await sql('SELECT is_active, requires_approval FROM workflows WHERE id = $1', [workflowId]);
    const intBefore = await sql('SELECT status, endpoint_url FROM integrations WHERE id = $1', [integrationId]);
    const r = as(app, 'raj');
    expect((await r.patch('/api/v1/workspace', { name: 'Taken Over' })).status).toBe(403);
    expect((await r.patch(`/api/v1/workflows/${workflowId}`, { isActive: false, requiresApproval: false })).status).toBe(403);
    expect((await r.patch(`/api/v1/integrations/${integrationId}`, { status: 'connected', endpointUrl: 'https://attacker.example' })).status).toBe(403);
    expect(await sql('SELECT name FROM tenants WHERE id = $1', [tenant])).toEqual(before);
    expect(await sql('SELECT is_active, requires_approval FROM workflows WHERE id = $1', [workflowId])).toEqual(wfBefore);
    expect(await sql('SELECT status, endpoint_url FROM integrations WHERE id = $1', [integrationId])).toEqual(intBefore);
  });

  it('a viewer cannot archive an account', async () => {
    const res = await as(app, 'vera').delete(`/api/v1/accounts/${accountId}`);
    expect(res.status).toBe(403);
    const [acc] = await sql<{ deleted_at: Date | null }>('SELECT deleted_at FROM accounts WHERE id = $1', [accountId]);
    expect(acc.deleted_at).toBeNull();
  });

  it('a viewer cannot convert a lead', async () => {
    const res = await as(app, 'vera').post(`/api/v1/leads/${leadId}/convert`, {});
    expect(res.status).toBe(403);
  });
});
