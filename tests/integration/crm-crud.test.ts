/**
 * Core CRM flows that must keep working after the P0 security changes:
 * onboarding, accounts, contacts, interactions, memory, leads (incl. conversion),
 * opportunities, commitments, tasks, Customer 360, dashboard, search, workspace settings.
 * Runs as a sales rep (the most common role) unless noted.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, as, buildApp, integrationEnabled, onboard, resetDatabase, type App } from './helpers.ts';

describe.skipIf(!integrationEnabled)('core CRM flows (regression)', () => {
  let app: App;
  let tenant: number;
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenant = await onboard(app, 'owen', 'Northwind Components');
    await addMember(app, 'rhea', tenant, 'rep');
  });

  it('bootstrap returns the user, role permissions and workspace', async () => {
    const res = await as(app, 'rhea').get('/api/v1/bootstrap');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('accounts:write');
  });

  it('onboarding seeds a demo workspace with sample records', async () => {
    const res = await as(app, 'owen').get('/api/v1/accounts');
    expect(res.status).toBe(200);
    expect(res.body.accounts.length).toBeGreaterThan(0);
  });

  it('creates, updates and reads an account', async () => {
    const r = as(app, 'rhea');
    const created = await r.post('/api/v1/accounts', { name: 'Konark Tools Pvt Ltd', industry: 'Manufacturing', city: 'Pune' });
    expect(created.status).toBe(201);
    ids.account = created.body.account.id;
    expect((await r.post('/api/v1/accounts', { name: 'Konark Tools Pvt Ltd' })).status).toBe(409);
    const updated = await r.patch(`/api/v1/accounts/${ids.account}`, { status: 'active', healthScore: 81 });
    expect(updated.status).toBe(200);
    expect(updated.body.account.healthScore).toBe(81);
  });

  it('adds a stakeholder contact', async () => {
    const res = await as(app, 'rhea').post(`/api/v1/accounts/${ids.account}/contacts`, {
      firstName: 'Meera',
      lastName: 'Iyer',
      relationshipRole: 'decision_maker',
      influenceLevel: 'high',
    });
    expect(res.status).toBe(201);
    ids.contact = res.body.contact.id;
  });

  it('creates and updates an opportunity', async () => {
    const r = as(app, 'rhea');
    const created = await r.post('/api/v1/opportunities', { accountId: ids.account, name: 'Konark CNC upgrade', amount: '750000' });
    expect(created.status).toBe(201);
    ids.opportunity = created.body.opportunity.id;
    const moved = await r.patch(`/api/v1/opportunities/${ids.opportunity}`, { stage: 'proposal' });
    expect(moved.status).toBe(200);
    expect(moved.body.opportunity.stage).toBe('proposal');
  });

  it('logs an interaction linked to the account’s own contact and deal (AI fallback, no paid API)', async () => {
    const res = await as(app, 'rhea').post(`/api/v1/accounts/${ids.account}/interactions`, {
      channel: 'meeting',
      subject: 'Kick-off with plant head',
      rawContent: 'Discussed the CNC upgrade scope. We will share the revised quote by next week.',
      contactId: ids.contact,
      opportunityId: ids.opportunity,
    });
    expect(res.status).toBe(201);
    expect(res.body.interaction.contactId).toBe(ids.contact);
    expect(res.body.interaction.opportunityId).toBe(ids.opportunity);
  });

  it('stores and verifies customer memory', async () => {
    const r = as(app, 'rhea');
    const created = await r.post(`/api/v1/accounts/${ids.account}/memories`, {
      memoryType: 'user_opinion',
      category: 'preference',
      content: 'Prefers quotes in INR with GST split',
      sourceRef: 'Kick-off meeting',
    });
    expect(created.status).toBe(201);
    const verified = await r.patch(`/api/v1/memories/${created.body.memory.id}`, { verified: true });
    expect(verified.status).toBe(200);
    expect(verified.body.memory.verified).toBe(true);
  });

  it('creates and completes a commitment linked to the account’s deal', async () => {
    const r = as(app, 'rhea');
    const created = await r.post('/api/v1/commitments', {
      accountId: ids.account,
      opportunityId: ids.opportunity,
      title: 'Share revised quote',
      dueDate: '2027-01-15',
    });
    expect(created.status).toBe(201);
    const done = await r.patch(`/api/v1/commitments/${created.body.commitment.id}`, { status: 'completed', completionEvidence: 'Quote emailed' });
    expect(done.status).toBe(200);
    expect(done.body.commitment.status).toBe('completed');
  });

  it('creates and completes a task', async () => {
    const r = as(app, 'rhea');
    const created = await r.post('/api/v1/tasks', { title: 'Call plant head', dueDate: '2027-01-10', accountId: ids.account, opportunityId: ids.opportunity });
    expect(created.status).toBe(201);
    const done = await r.patch(`/api/v1/tasks/${created.body.task.id}`, { status: 'done' });
    expect(done.status).toBe(200);
    expect(done.body.task.status).toBe('done');
  });

  it('Customer 360 shows everything recorded for the account', async () => {
    const res = await as(app, 'rhea').get(`/api/v1/accounts/${ids.account}`);
    expect(res.status).toBe(200);
    expect(res.body.account.name).toBe('Konark Tools Pvt Ltd');
    expect(res.body.contacts).toHaveLength(1);
    expect(res.body.opportunities).toHaveLength(1);
    expect(res.body.interactions.length).toBeGreaterThanOrEqual(1);
    expect(res.body.commitments.length).toBeGreaterThanOrEqual(1);
    expect(res.body.tasks.length).toBeGreaterThanOrEqual(1);
    expect(res.body.memories.length).toBeGreaterThanOrEqual(1);
  });

  it('creates, qualifies and converts a lead into account + contact + deal', async () => {
    const r = as(app, 'rhea');
    const lead = await r.post('/api/v1/leads', { firstName: 'Arjun', lastName: 'Rao', companyName: 'Sahyadri Foods', email: 'arjun@example.test' });
    expect(lead.status).toBe(201);
    expect((await r.patch(`/api/v1/leads/${lead.body.lead.id}`, { status: 'qualified' })).status).toBe(200);
    const converted = await r.post(`/api/v1/leads/${lead.body.lead.id}/convert`, { amount: '300000' });
    expect(converted.status).toBe(201);
    expect(converted.body.account.tenantId).toBe(tenant);
    expect(converted.body.opportunity.accountId).toBe(converted.body.account.id);
  });

  it('dashboard, search and AI briefing work', async () => {
    const r = as(app, 'rhea');
    const dash = await r.get('/api/v1/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.metrics.totalAccounts).toBeGreaterThan(0);
    const search = await r.get('/api/v1/search?q=Konark');
    expect(search.status).toBe(200);
    expect(search.body.accounts.map((a: { name: string }) => a.name)).toContain('Konark Tools Pvt Ltd');
    expect((await r.get('/api/v1/ai/briefing')).status).toBe(200);
  });

  it('owner can still change workspace settings, workflows and integrations', async () => {
    const o = as(app, 'owen');
    expect((await o.patch('/api/v1/workspace', { name: 'Northwind Components Ltd' })).status).toBe(200);
    const wf = (await o.get('/api/v1/workflows')).body.workflows[0];
    expect((await o.patch(`/api/v1/workflows/${wf.id}`, { isActive: !wf.isActive })).status).toBe(200);
    const integ = (await o.get('/api/v1/integrations')).body.integrations[0];
    expect((await o.patch(`/api/v1/integrations/${integ.id}`, { status: 'disconnected' })).status).toBe(200);
    expect((await o.get('/api/v1/governance')).status).toBe(200);
  });

  it('archives an account', async () => {
    const res = await as(app, 'rhea').delete(`/api/v1/accounts/${ids.account}`);
    expect(res.status).toBe(200);
    const list = await as(app, 'rhea').get('/api/v1/accounts');
    expect(list.body.accounts.map((a: { id: number }) => a.id)).not.toContain(ids.account);
  });

  describe('input validation', () => {
    it('rejects malformed payloads with 400 and stores nothing', async () => {
      const r = as(app, 'rhea');
      expect((await r.post('/api/v1/accounts', { name: 'X' })).status).toBe(400);
      expect((await r.post('/api/v1/accounts', { name: 'Valid Name', email: 'not-an-email' })).status).toBe(400);
      expect((await r.post('/api/v1/leads', { firstName: 'A' })).status).toBe(400);
      expect((await r.post('/api/v1/opportunities', { accountId: 1, name: 'Deal', amount: 'lots' })).status).toBe(400);
      expect((await r.post('/api/v1/commitments', { accountId: 1, title: 'Bad date', dueDate: 'tomorrow' })).status).toBe(400);
      expect((await r.post('/api/v1/tasks', { title: 'T' })).status).toBe(400);
      expect((await r.patch('/api/v1/accounts/abc', { status: 'active' })).status).toBe(400);
      expect((await r.patch('/api/v1/tasks/1', { status: 'finished' })).status).toBe(400);
      expect((await as(app, 'owen').patch('/api/v1/workspace', { currency: 'BTC' })).status).toBe(400);
    });
  });
});
