/**
 * P0 release gate — a user in workspace A can never read or change workspace B's data,
 * including by passing B's record IDs inside a request body (Issue #1).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { as, buildApp, integrationEnabled, onboard, resetDatabase, sql, type App } from './helpers.ts';

describe.skipIf(!integrationEnabled)('tenant and related-record isolation', () => {
  let app: App;
  let tenantA: number;
  let tenantB: number;
  const b: Record<string, number> = {};
  let accountA: number;

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenantA = await onboard(app, 'alice', 'Alpha Traders');
    tenantB = await onboard(app, 'bob', 'Beta Logistics');
    await sql("UPDATE accounts SET name = 'Beta Secret Customer' WHERE id = (SELECT min(id) FROM accounts WHERE tenant_id = $1)", [tenantB]);
    const one = async (q: string, t: number) => (await sql<{ id: number }>(q, [t]))[0].id;
    accountA = await one('SELECT min(id) AS id FROM accounts WHERE tenant_id = $1', tenantA);
    for (const [key, table] of [
      ['account', 'accounts'],
      ['contact', 'contacts'],
      ['lead', 'leads'],
      ['opportunity', 'opportunities'],
      ['commitment', 'commitments'],
      ['task', 'tasks'],
      ['memory', 'customer_memories'],
      ['workflow', 'workflows'],
      ['integration', 'integrations'],
    ] as const) {
      b[key] = await one(`SELECT min(id) AS id FROM ${table} WHERE tenant_id = $1`, tenantB);
    }
  });

  it('cannot read another workspace’s records', async () => {
    const a = as(app, 'alice');
    expect((await a.get(`/api/v1/accounts/${b.account}`)).status).toBe(404);

    const lists = {
      accounts: (await a.get('/api/v1/accounts')).body.accounts,
      leads: (await a.get('/api/v1/leads')).body.leads,
      opportunities: (await a.get('/api/v1/opportunities')).body.opportunities,
      commitments: (await a.get('/api/v1/commitments')).body.commitments,
      tasks: (await a.get('/api/v1/tasks')).body.tasks,
      workflows: (await a.get('/api/v1/workflows')).body.workflows,
      integrations: (await a.get('/api/v1/integrations')).body.integrations,
    };
    for (const [name, rows] of Object.entries(lists)) {
      expect(Array.isArray(rows), name).toBe(true);
      expect(rows.length, name).toBeGreaterThan(0);
      expect(rows.every((r: { tenantId: number }) => r.tenantId === tenantA), `${name} leaked another tenant`).toBe(true);
    }

    const search = await a.get('/api/v1/search?q=Beta');
    expect(search.status).toBe(200);
    expect(JSON.stringify(search.body)).not.toContain('Beta Secret Customer');

    const governance = (await a.get('/api/v1/governance')).body;
    expect(governance.auditLogs.every((l: { tenantId: number }) => l.tenantId === tenantA)).toBe(true);
    expect(governance.roles.every((r: { tenantId: number }) => r.tenantId === tenantA)).toBe(true);
  });

  it('cannot change or archive another workspace’s records (404, data unchanged)', async () => {
    const a = as(app, 'alice');
    const attempts = [
      ['PATCH account', await a.patch(`/api/v1/accounts/${b.account}`, { status: 'churned' })],
      ['archive account', await a.delete(`/api/v1/accounts/${b.account}`)],
      ['add contact', await a.post(`/api/v1/accounts/${b.account}/contacts`, { firstName: 'X', lastName: 'Y' })],
      ['log interaction', await a.post(`/api/v1/accounts/${b.account}/interactions`, { subject: 'Sneaky', rawContent: 'Cross tenant write', autoExtractIntelligence: false })],
      ['add memory', await a.post(`/api/v1/accounts/${b.account}/memories`, { memoryType: 'user_opinion', category: 'risk', content: 'abc', sourceRef: 'Test source' })],
      ['edit memory', await a.patch(`/api/v1/memories/${b.memory}`, { content: 'Overwritten by A' })],
      ['edit lead', await a.patch(`/api/v1/leads/${b.lead}`, { status: 'unqualified' })],
      ['convert lead', await a.post(`/api/v1/leads/${b.lead}/convert`, {})],
      ['edit deal', await a.patch(`/api/v1/opportunities/${b.opportunity}`, { stage: 'closed_lost' })],
      ['create deal on B account', await a.post('/api/v1/opportunities', { accountId: b.account, name: 'Cross deal', amount: '10' })],
      ['edit commitment', await a.patch(`/api/v1/commitments/${b.commitment}`, { status: 'cancelled' })],
      ['create commitment on B account', await a.post('/api/v1/commitments', { accountId: b.account, title: 'Cross promise', dueDate: '2027-01-01' })],
      ['edit task', await a.patch(`/api/v1/tasks/${b.task}`, { status: 'done' })],
      ['create task on B account', await a.post('/api/v1/tasks', { title: 'Cross task', dueDate: '2027-01-01', accountId: b.account })],
      ['toggle workflow', await a.patch(`/api/v1/workflows/${b.workflow}`, { isActive: false })],
      ['configure integration', await a.patch(`/api/v1/integrations/${b.integration}`, { status: 'connected' })],
    ] as const;
    for (const [name, res] of attempts) expect(res.status, name).toBe(404);

    const [acc] = await sql<{ status: string; deleted_at: Date | null }>('SELECT status, deleted_at FROM accounts WHERE id = $1', [b.account]);
    expect(acc.deleted_at).toBeNull();
    expect(acc.status).not.toBe('churned');
    const [mem] = await sql<{ content: string }>('SELECT content FROM customer_memories WHERE id = $1', [b.memory]);
    expect(mem.content).not.toBe('Overwritten by A');
    const [lead] = await sql<{ status: string }>('SELECT status FROM leads WHERE id = $1', [b.lead]);
    expect(lead.status).not.toBe('converted');
    const [{ count }] = await sql<{ count: string }>(
      "SELECT count(*) FROM contacts WHERE tenant_id = $1 AND first_name = 'X'",
      [tenantB]
    );
    expect(count).toBe('0');
  });

  it('cannot attach another workspace’s contact or deal to its own records', async () => {
    const a = as(app, 'alice');
    const interaction = await a.post(`/api/v1/accounts/${accountA}/interactions`, {
      subject: 'Cross-tenant contact link',
      rawContent: 'Trying to attach another tenant contact.',
      contactId: b.contact,
      autoExtractIntelligence: false,
    });
    expect(interaction.status).toBe(400);
    const interactionOpp = await a.post(`/api/v1/accounts/${accountA}/interactions`, {
      subject: 'Cross-tenant deal link',
      rawContent: 'Trying to attach another tenant deal.',
      opportunityId: b.opportunity,
      autoExtractIntelligence: false,
    });
    expect(interactionOpp.status).toBe(400);
    const commitment = await a.post('/api/v1/commitments', { accountId: accountA, title: 'Cross deal promise', dueDate: '2027-01-01', opportunityId: b.opportunity });
    expect(commitment.status).toBe(400);
    const task = await a.post('/api/v1/tasks', { title: 'Cross deal task', dueDate: '2027-01-01', opportunityId: b.opportunity });
    expect(task.status).toBe(400);

    const [{ count }] = await sql<{ count: string }>(
      'SELECT count(*) FROM interactions WHERE tenant_id = $1 AND (contact_id = $2 OR opportunity_id = $3)',
      [tenantA, b.contact, b.opportunity]
    );
    expect(count).toBe('0');
  });

  it('cannot attach a contact or deal from a different account in the same workspace', async () => {
    const [otherContact] = await sql<{ id: number }>('SELECT id FROM contacts WHERE tenant_id = $1 AND account_id <> $2 LIMIT 1', [tenantA, accountA]);
    const [otherOpp] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE tenant_id = $1 AND account_id <> $2 LIMIT 1', [tenantA, accountA]);
    const a = as(app, 'alice');
    const res = await a.post(`/api/v1/accounts/${accountA}/interactions`, {
      subject: 'Wrong account contact',
      rawContent: 'Contact from another account.',
      contactId: otherContact.id,
      autoExtractIntelligence: false,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/different account/);
    const com = await a.post('/api/v1/commitments', { accountId: accountA, title: 'Wrong account deal', dueDate: '2027-01-01', opportunityId: otherOpp.id });
    expect(com.status).toBe(400);
    const task = await a.post('/api/v1/tasks', { title: 'Wrong account deal', dueDate: '2027-01-01', accountId: accountA, opportunityId: otherOpp.id });
    expect(task.status).toBe(400);
  });

  it('cannot add new activity to an archived account', async () => {
    const a = as(app, 'alice');
    const created = await a.post('/api/v1/accounts', { name: 'Soon Archived Pvt Ltd' });
    const id = created.body.account.id;
    expect((await a.delete(`/api/v1/accounts/${id}`)).status).toBe(200);
    expect((await a.get(`/api/v1/accounts/${id}`)).status).toBe(404);
    expect((await a.post(`/api/v1/accounts/${id}/contacts`, { firstName: 'A', lastName: 'B' })).status).toBe(404);
    expect((await a.post(`/api/v1/accounts/${id}/interactions`, { subject: 'Late note', rawContent: 'After archive', autoExtractIntelligence: false })).status).toBe(404);
    expect((await a.post(`/api/v1/accounts/${id}/memories`, { memoryType: 'user_opinion', category: 'risk', content: 'abc', sourceRef: 'Test source' })).status).toBe(404);
    expect((await a.post('/api/v1/opportunities', { accountId: id, name: 'Late deal', amount: '10' })).status).toBe(404);
    expect((await a.post('/api/v1/commitments', { accountId: id, title: 'Archived', dueDate: '2027-01-01' })).status).toBe(404);
    expect((await a.post('/api/v1/tasks', { title: 'Archived task', dueDate: '2027-01-01', accountId: id })).status).toBe(404);
  });

  it('the AI copilot only sees the caller’s workspace', async () => {
    const res = await as(app, 'alice').post('/api/v1/ai/copilot', { query: 'Summarise every customer account we have.' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('Beta Secret Customer');
  });
});
