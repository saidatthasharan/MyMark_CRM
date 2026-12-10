import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, as, buildApp, integrationEnabled, onboard, resetDatabase, sql, type App } from './helpers.ts';

describe.skipIf(!integrationEnabled)('Release 2 — Customer 360', () => {
  let app: App;
  let tenantA: number;
  let tenantB: number;
  let accountId: number;
  let contactIds: number[];
  let oppId: number;
  let otherAccountContact: number;

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenantA = await onboard(app, 'alice', 'Alpha Traders');
    tenantB = await onboard(app, 'bob', 'Beta Logistics');
    await addMember(app, 'victor', tenantA, 'viewer');
    // Sample data: the first account (Deccan) has two contacts and one opportunity.
    [{ id: accountId }] = await sql<{ id: number }>(
      `SELECT id FROM accounts WHERE tenant_id = $1 AND name LIKE 'Deccan%'`,
      [tenantA]
    );
    contactIds = (await sql<{ id: number }>('SELECT id FROM contacts WHERE account_id = $1 ORDER BY id', [accountId])).map((r) => r.id);
    [{ id: oppId }] = await sql<{ id: number }>('SELECT id FROM opportunities WHERE account_id = $1', [accountId]);
    [{ id: otherAccountContact }] = await sql<{ id: number }>(
      'SELECT id FROM contacts WHERE tenant_id = $1 AND account_id <> $2 LIMIT 1',
      [tenantA, accountId]
    );
  });

  describe('unified timeline', () => {
    it('merges interactions, commitments, tasks, opportunities and memories, newest first', async () => {
      const res = await as(app, 'alice').get(`/api/v1/accounts/${accountId}/timeline`);
      expect(res.status).toBe(200);
      const kinds = new Set(res.body.items.map((i: { kind: string }) => i.kind));
      expect(kinds).toEqual(new Set(['interaction', 'commitment', 'task', 'opportunity', 'memory']));
      const times = res.body.items.map((i: { occurredAt: string }) => i.occurredAt);
      expect([...times].sort().reverse()).toEqual(times);
      for (const item of res.body.items) {
        expect(item.source).toBeTruthy();
        expect(item.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      }
    });

    it('shows opportunity stage changes from the audit history', async () => {
      await as(app, 'alice').patch(`/api/v1/opportunities/${oppId}`, { stage: 'closed_won' });
      const res = await as(app, 'alice').get(`/api/v1/accounts/${accountId}/timeline?types=opportunity`);
      expect(res.body.items.some((i: { event: string; body: string }) => i.event === 'stage_changed' && /closed_won/.test(i.body))).toBe(true);
    });

    it('filters by type, contact, opportunity and search text', async () => {
      const a = as(app, 'alice');
      const onlyTasks = await a.get(`/api/v1/accounts/${accountId}/timeline?types=task`);
      expect(onlyTasks.body.items.length).toBeGreaterThan(0);
      expect(onlyTasks.body.items.every((i: { kind: string }) => i.kind === 'task')).toBe(true);

      const byContact = await a.get(`/api/v1/accounts/${accountId}/timeline?contactId=${contactIds[0]}`);
      expect(byContact.body.items.every((i: { contactId: number }) => i.contactId === contactIds[0])).toBe(true);

      const byOpp = await a.get(`/api/v1/accounts/${accountId}/timeline?opportunityId=${oppId}`);
      expect(byOpp.body.items.length).toBeGreaterThan(0);
      expect(byOpp.body.items.every((i: { opportunityId: number }) => i.opportunityId === oppId)).toBe(true);

      const search = await a.get(`/api/v1/accounts/${accountId}/timeline?q=GST`);
      expect(search.body.total).toBeGreaterThan(0);
      const none = await a.get(`/api/v1/accounts/${accountId}/timeline?q=zzzz-no-match`);
      expect(none.body.items).toEqual([]);
    });

    it('rejects invalid filters', async () => {
      expect((await as(app, 'alice').get(`/api/v1/accounts/${accountId}/timeline?types=bogus`)).status).toBe(400);
      expect((await as(app, 'alice').get(`/api/v1/accounts/abc/timeline`)).status).toBe(400);
    });

    it('is readable by viewers and hidden from other tenants', async () => {
      expect((await as(app, 'victor').get(`/api/v1/accounts/${accountId}/timeline`)).status).toBe(200);
      expect((await as(app, 'bob').get(`/api/v1/accounts/${accountId}/timeline`)).status).toBe(404);
    });
  });

  describe('stakeholders & relationships', () => {
    let relationshipId: number;

    it('lists stakeholders with engagement history', async () => {
      const res = await as(app, 'alice').get(`/api/v1/accounts/${accountId}/stakeholders`);
      expect(res.status).toBe(200);
      expect(res.body.stakeholders).toHaveLength(contactIds.length);
      const primary = res.body.stakeholders.find((s: { id: number }) => s.id === contactIds[0]);
      expect(primary.interactionCount).toBeGreaterThanOrEqual(1);
      expect(primary.lastInteractionAt).toBeTruthy();
      expect(primary.relationshipStrength).toBe('unknown');
    });

    it('creates a directed relationship between two stakeholders', async () => {
      const res = await as(app, 'alice').post(`/api/v1/accounts/${accountId}/relationships`, {
        fromContactId: contactIds[1],
        toContactId: contactIds[0],
        relationshipType: 'reports_to',
        notes: 'Ananya reports to Srinivas',
      });
      expect(res.status).toBe(201);
      relationshipId = res.body.relationship.id;
      const list = await as(app, 'alice').get(`/api/v1/accounts/${accountId}/stakeholders`);
      expect(list.body.relationships).toHaveLength(1);
      const [audit] = await sql<{ action: string }>(
        "SELECT action FROM audit_logs WHERE entity_type = 'contact_relationship' AND entity_id = $1",
        [relationshipId]
      );
      expect(audit.action).toBe('relationship.created');
    });

    it('rejects duplicates, self-links and cross-account links', async () => {
      const a = as(app, 'alice');
      const url = `/api/v1/accounts/${accountId}/relationships`;
      expect((await a.post(url, { fromContactId: contactIds[1], toContactId: contactIds[0], relationshipType: 'reports_to' })).status).toBe(409);
      expect((await a.post(url, { fromContactId: contactIds[0], toContactId: contactIds[0], relationshipType: 'works_with' })).status).toBe(400);
      expect((await a.post(url, { fromContactId: contactIds[0], toContactId: otherAccountContact, relationshipType: 'works_with' })).status).toBe(400);
      expect((await a.post(url, { fromContactId: contactIds[0], toContactId: contactIds[1], relationshipType: 'friends' })).status).toBe(400);
    });

    it('denies viewers and other tenants', async () => {
      expect(
        (await as(app, 'victor').post(`/api/v1/accounts/${accountId}/relationships`, {
          fromContactId: contactIds[0],
          toContactId: contactIds[1],
          relationshipType: 'works_with',
        })).status
      ).toBe(403);
      expect((await as(app, 'bob').delete(`/api/v1/relationships/${relationshipId}`)).status).toBe(404);
      expect((await as(app, 'bob').patch(`/api/v1/contacts/${contactIds[0]}`, { sentiment: 'negative' })).status).toBe(404);
    });

    it('edits a stakeholder and keeps a single primary contact', async () => {
      const a = as(app, 'alice');
      const res = await a.patch(`/api/v1/contacts/${contactIds[1]}`, {
        relationshipStrength: 'strong',
        influenceLevel: 'medium',
        isPrimary: true,
      });
      expect(res.status).toBe(200);
      expect(res.body.contact.relationshipStrength).toBe('strong');
      const primaries = await sql('SELECT id FROM contacts WHERE account_id = $1 AND is_primary', [accountId]);
      expect(primaries).toEqual([{ id: contactIds[1] }]);
      expect((await a.patch(`/api/v1/contacts/${contactIds[1]}`, { tenantId: tenantB })).status).toBe(400); // unknown field rejected
    });

    it('deletes a relationship', async () => {
      expect((await as(app, 'alice').delete(`/api/v1/relationships/${relationshipId}`)).status).toBe(200);
      const list = await as(app, 'alice').get(`/api/v1/accounts/${accountId}/stakeholders`);
      expect(list.body.relationships).toHaveLength(0);
    });
  });

  describe('commitment ledger', () => {
    it('stores AI-extracted promises as proposed, not open work', async () => {
      const before = await as(app, 'alice').get('/api/v1/dashboard');
      const res = await as(app, 'alice').post(`/api/v1/accounts/${accountId}/interactions`, {
        channel: 'call',
        subject: 'Pricing follow-up',
        rawContent: 'Customer asked for revised pricing. We will send over the revised quote by Friday.',
        contactId: contactIds[0],
        opportunityId: oppId,
      });
      expect(res.status).toBe(201);
      expect(res.body.extractedCommitments.length).toBeGreaterThan(0);
      for (const c of res.body.extractedCommitments) {
        expect(c.status).toBe('proposed');
        expect(c.source).toBe('ai_extraction');
        expect(c.interactionId).toBe(res.body.interaction.id);
      }
      for (const m of res.body.extractedMemories) {
        expect(m.memoryType).toBe('ai_inference');
        expect(m.verified).toBe(false);
      }
      const after = await as(app, 'alice').get('/api/v1/dashboard');
      expect(after.body.metrics.openCommitments).toBe(before.body.metrics.openCommitments);
      expect(after.body.metrics.proposedCommitments).toBe(
        before.body.metrics.proposedCommitments + res.body.extractedCommitments.length
      );
    });

    it('confirms, completes (notes required) and reopens a commitment with audit records', async () => {
      const a = as(app, 'alice');
      const [proposed] = await sql<{ id: number }>(
        "SELECT id FROM commitments WHERE account_id = $1 AND status = 'proposed' LIMIT 1",
        [accountId]
      );
      expect((await a.patch(`/api/v1/commitments/${proposed.id}`, { status: 'completed', completionEvidence: 'x' })).status).toBe(400);
      expect((await a.patch(`/api/v1/commitments/${proposed.id}`, { status: 'open' })).status).toBe(200);
      expect((await a.patch(`/api/v1/commitments/${proposed.id}`, { status: 'completed' })).status).toBe(400);
      const done = await a.patch(`/api/v1/commitments/${proposed.id}`, {
        status: 'completed',
        completionEvidence: 'Quote v2 emailed to Srinivas',
      });
      expect(done.status).toBe(200);
      expect(done.body.commitment.completedAt).toBeTruthy();
      expect(done.body.commitment.completionEvidence).toBe('Quote v2 emailed to Srinivas');
      const actions = (await sql<{ action: string }>(
        "SELECT action FROM audit_logs WHERE entity_type = 'commitment' AND entity_id = $1 ORDER BY id",
        [proposed.id]
      )).map((r) => r.action);
      expect(actions).toEqual(['commitment.confirmed', 'commitment.updated']);
      const reopened = await a.patch(`/api/v1/commitments/${proposed.id}`, { status: 'open' });
      expect(reopened.body.commitment.completedAt).toBeNull();
    });

    it('requires a reason to dismiss or cancel', async () => {
      const a = as(app, 'alice');
      const created = await a.post('/api/v1/commitments', { accountId, title: 'Share case study', dueDate: '2027-02-01' });
      const id = created.body.commitment.id;
      expect((await a.patch(`/api/v1/commitments/${id}`, { status: 'cancelled' })).status).toBe(400);
      const ok = await a.patch(`/api/v1/commitments/${id}`, { status: 'cancelled', cancelReason: 'Customer no longer needs it' });
      expect(ok.status).toBe(200);
      expect(ok.body.commitment.cancelReason).toBe('Customer no longer needs it');
    });

    it('creates with contact/opportunity/owner links and edits title, due date and owner', async () => {
      const a = as(app, 'alice');
      const rep = await addMember(app, 'rita', tenantA, 'rep');
      const created = await a.post('/api/v1/commitments', {
        accountId,
        contactId: contactIds[0],
        opportunityId: oppId,
        ownerUserId: rep,
        title: 'Run pilot walkthrough',
        dueDate: '2027-03-01',
        source: 'copilot',
      });
      expect(created.status).toBe(201);
      expect(created.body.commitment.ownerUserId).toBe(rep);
      expect(created.body.commitment.source).toBe('copilot');
      const edited = await a.patch(`/api/v1/commitments/${created.body.commitment.id}`, {
        title: 'Run pilot walkthrough (Tamil + English)',
        dueDate: '2027-03-05',
      });
      expect(edited.body.commitment.dueDate).toBe('2027-03-05');
      const bobId = (await sql<{ id: number }>("SELECT id FROM users WHERE uid = 'bob'"))[0].id;
      expect((await a.patch(`/api/v1/commitments/${created.body.commitment.id}`, { ownerUserId: bobId })).status).toBe(400);
      expect((await a.post('/api/v1/commitments', { accountId, title: 'Bad contact', dueDate: '2027-03-01', contactId: otherAccountContact })).status).toBe(400);
    });

    it('derives overdue status and owner names in the account 360 payload', async () => {
      const a = as(app, 'alice');
      await a.post('/api/v1/commitments', { accountId, title: 'Past due item', dueDate: '2020-01-01' });
      const res = await a.get(`/api/v1/accounts/${accountId}`);
      const past = res.body.commitments.find((c: { title: string }) => c.title === 'Past due item');
      expect(past.status).toBe('overdue');
      expect(past.ownerName).toBe('alice');
    });

    it('does not let another tenant touch the ledger', async () => {
      const [c] = await sql<{ id: number }>('SELECT id FROM commitments WHERE tenant_id = $1 LIMIT 1', [tenantA]);
      expect((await as(app, 'bob').patch(`/api/v1/commitments/${c.id}`, { status: 'cancelled', cancelReason: 'x' })).status).toBe(404);
      const bobList = await as(app, 'bob').get('/api/v1/commitments');
      expect(bobList.body.commitments.every((x: { accountId: number }) => x.accountId !== accountId)).toBe(true);
    });
  });

  it('lists workspace members for owner pickers, tenant-scoped', async () => {
    const res = await as(app, 'alice').get('/api/v1/users');
    const uids = res.body.users.map((u: { email: string }) => u.email);
    expect(uids).toContain('alice@example.test');
    expect(uids).not.toContain('bob@example.test');
  });
});
