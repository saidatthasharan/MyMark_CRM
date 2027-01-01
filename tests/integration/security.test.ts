import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, as, buildApp, integrationEnabled, onboard, resetDatabase, sql, type App } from './helpers.ts';

describe.skipIf(!integrationEnabled)('authorisation & tenant isolation (Release 1)', () => {
  let app: App;
  let tenantA: number;
  let tenantB: number;
  let accountA: number;
  let accountB: number;
  let contactB: number;
  let oppB: number;

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenantA = await onboard(app, 'alice', 'Alpha Traders');
    tenantB = await onboard(app, 'bob', 'Beta Logistics');
    await addMember(app, 'victor', tenantA, 'viewer');
    await addMember(app, 'rita', tenantA, 'rep');
    [{ id: accountA }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantA]);
    [{ id: accountB }] = await sql<{ id: number }>('SELECT id FROM accounts WHERE tenant_id = $1 ORDER BY id LIMIT 1', [tenantB]);
    [{ id: contactB }] = await sql<{ id: number }>('SELECT id FROM contacts WHERE tenant_id = $1 LIMIT 1', [tenantB]);
    [{ id: oppB }] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE tenant_id = $1 LIMIT 1', [tenantB]);
  });

  it('rejects a revoked token and a disabled user (C-04)', async () => {
    const supertest = (await import('supertest')).default;
    const revoked = await supertest(app).get('/api/v1/accounts').set('Authorization', 'Bearer test:alice;revoked');
    const disabled = await supertest(app).get('/api/v1/accounts').set('Authorization', 'Bearer test:alice;disabled');
    expect(revoked.status).toBe(401);
    expect(revoked.body.error).toMatch(/revoked/);
    expect(disabled.status).toBe(401);
    expect(disabled.body.error).toMatch(/disabled/);
    expect((await as(app, 'alice').get('/api/v1/accounts')).status).toBe(200);
  });

  it('rejects requests without a valid token', async () => {
    const supertest = (await import('supertest')).default;
    expect((await supertest(app).get('/api/v1/accounts')).status).toBe(401);
    expect((await supertest(app).get('/api/v1/accounts').set('Authorization', 'Bearer nope')).status).toBe(401);
  });

  it('lets a viewer read but not write', async () => {
    const v = as(app, 'victor');
    expect((await v.get('/api/v1/accounts')).status).toBe(200);
    expect((await v.get(`/api/v1/accounts/${accountA}/timeline`)).status).toBe(200);

    const writes = [
      await v.post('/api/v1/accounts', { name: 'Should Fail Ltd' }),
      await v.patch(`/api/v1/accounts/${accountA}`, { status: 'churned' }),
      await v.delete(`/api/v1/accounts/${accountA}`),
      await v.post(`/api/v1/accounts/${accountA}/contacts`, { firstName: 'A', lastName: 'B' }),
      await v.post(`/api/v1/accounts/${accountA}/interactions`, { subject: 'Hi there', rawContent: 'Hello world' }),
      await v.post('/api/v1/commitments', { accountId: accountA, title: 'Do a thing', dueDate: '2027-01-01' }),
      await v.post('/api/v1/tasks', { title: 'Task', dueDate: '2027-01-01' }),
      await v.patch('/api/v1/workspace', { name: 'Hijacked' }),
      await v.patch('/api/v1/integrations/1', { status: 'connected' }),
    ];
    for (const r of writes) {
      expect(r.status).toBe(403);
      expect(r.body.requiredPermission).toBeTruthy();
    }
    const [acc] = await sql<{ status: string; deleted_at: Date | null }>('SELECT status, deleted_at FROM accounts WHERE id = $1', [accountA]);
    expect(acc.deleted_at).toBeNull();
  });

  it('blocks a rep from workspace administration but allows record work', async () => {
    const r = as(app, 'rita');
    expect((await r.patch('/api/v1/workspace', { name: 'Renamed' })).status).toBe(403);
    expect((await r.get('/api/v1/governance')).status).toBe(403);
    expect((await r.get('/api/v1/workflows')).status).toBe(403);
    const ok = await r.post('/api/v1/commitments', { accountId: accountA, title: 'Rep commitment', dueDate: '2027-01-01' });
    expect(ok.status).toBe(201);
  });

  it('returns 404 for another tenant’s account across all account routes', async () => {
    const a = as(app, 'alice');
    expect((await a.get(`/api/v1/accounts/${accountB}`)).status).toBe(404);
    expect((await a.get(`/api/v1/accounts/${accountB}/timeline`)).status).toBe(404);
    expect((await a.get(`/api/v1/accounts/${accountB}/stakeholders`)).status).toBe(404);
    expect((await a.patch(`/api/v1/accounts/${accountB}`, { status: 'churned' })).status).toBe(404);
    expect((await a.post(`/api/v1/accounts/${accountB}/contacts`, { firstName: 'X', lastName: 'Y' })).status).toBe(404);
    expect((await a.post('/api/v1/commitments', { accountId: accountB, title: 'Cross tenant', dueDate: '2027-01-01' })).status).toBe(404);
  });

  it('rejects linking records that belong to another tenant (IDOR)', async () => {
    const a = as(app, 'alice');
    const interaction = await a.post(`/api/v1/accounts/${accountA}/interactions`, {
      subject: 'Cross-tenant link',
      rawContent: 'Trying to attach another tenant contact.',
      contactId: contactB,
      autoExtractIntelligence: false,
    });
    expect(interaction.status).toBe(400);
    const commitment = await a.post('/api/v1/commitments', {
      accountId: accountA,
      title: 'Cross tenant opp',
      dueDate: '2027-01-01',
      opportunityId: oppB,
    });
    expect(commitment.status).toBe(400);
    const task = await a.post('/api/v1/tasks', { title: 'x task', dueDate: '2027-01-01', opportunityId: oppB });
    expect(task.status).toBe(400);
    const owner = await a.post('/api/v1/commitments', {
      accountId: accountA,
      title: 'Owner from other tenant',
      dueDate: '2027-01-01',
      ownerUserId: (await sql<{ id: number }>("SELECT id FROM users WHERE uid = 'bob'"))[0].id,
    });
    expect(owner.status).toBe(400);
  });

  it('rejects linking a contact from a different account in the same tenant', async () => {
    const [other] = await sql<{ id: number }>(
      'SELECT c.id FROM contacts c WHERE c.tenant_id = $1 AND c.account_id <> $2 LIMIT 1',
      [tenantA, accountA]
    );
    const res = await as(app, 'alice').post(`/api/v1/accounts/${accountA}/interactions`, {
      subject: 'Wrong account contact',
      rawContent: 'Contact from another account.',
      contactId: other.id,
      autoExtractIntelligence: false,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/different account/);
  });

  it('blocks new activity on archived accounts', async () => {
    const a = as(app, 'alice');
    const created = await a.post('/api/v1/accounts', { name: 'Soon Archived Pvt Ltd' });
    const id = created.body.account.id;
    expect((await a.delete(`/api/v1/accounts/${id}`)).status).toBe(200);
    expect((await a.post(`/api/v1/accounts/${id}/contacts`, { firstName: 'A', lastName: 'B' })).status).toBe(404);
    expect((await a.post(`/api/v1/accounts/${id}/memories`, { memoryType: 'verified_fact', category: 'risk', content: 'abc', sourceRef: 'Test source' })).status).toBe(404);
    expect((await a.post('/api/v1/commitments', { accountId: id, title: 'Archived', dueDate: '2027-01-01' })).status).toBe(404);
    expect((await a.get(`/api/v1/accounts/${id}/timeline`)).status).toBe(404);
  });

  it('task edits no longer wipe completion time', async () => {
    const a = as(app, 'alice');
    const t = await a.post('/api/v1/tasks', { title: 'Complete me', dueDate: '2027-01-01' });
    await a.patch(`/api/v1/tasks/${t.body.task.id}`, { status: 'done' });
    const r = await a.patch(`/api/v1/tasks/${t.body.task.id}`, { priority: 'high' });
    expect(r.body.task.completedAt).not.toBeNull();
  });
});
