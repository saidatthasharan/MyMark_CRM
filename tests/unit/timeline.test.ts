import { describe, expect, it } from 'vitest';
import { buildTimelineEvents, filterTimeline, type TimelineSources } from '../../src/server/timeline.ts';

function sources(): TimelineSources {
  return {
    interactions: [
      {
        id: 1,
        contactId: 10,
        opportunityId: 100,
        ownerUserId: 1,
        channel: 'call',
        subject: 'Renewal escalation',
        rawContent: 'Karthik raised dispatch delays at the Bengaluru depot.',
        extractedSummary: 'Renewal at risk due to delays.',
        sentiment: 'cautious',
        originalLanguage: 'en',
        provenanceSource: 'Call Summary Record',
        consentVerified: true,
        occurredAt: new Date('2026-12-01T10:00:00Z'),
      },
    ],
    commitments: [
      {
        id: 5,
        contactId: 10,
        opportunityId: 100,
        interactionId: 1,
        ownerUserId: 1,
        title: 'Send SLA root-cause report',
        dueDate: '2026-12-05',
        status: 'completed',
        source: 'ai_extraction',
        sourceQuote: 'We promised a root-cause report',
        completionEvidence: 'Emailed PDF to COO',
        cancelReason: null,
        completedAt: new Date('2026-12-04T09:00:00Z'),
        createdAt: new Date('2026-12-01T10:05:00Z'),
        updatedAt: new Date('2026-12-04T09:00:00Z'),
      },
      {
        id: 6,
        contactId: null,
        opportunityId: null,
        interactionId: null,
        ownerUserId: 2,
        title: 'Share pricing sheet',
        dueDate: '2026-12-10',
        status: 'cancelled',
        source: 'manual',
        sourceQuote: null,
        completionEvidence: null,
        cancelReason: 'Customer withdrew request',
        completedAt: null,
        createdAt: new Date('2026-11-20T08:00:00Z'),
        updatedAt: new Date('2026-11-22T08:00:00Z'),
      },
    ],
    tasks: [
      {
        id: 7,
        contactId: null,
        opportunityId: 100,
        assigneeUserId: 2,
        createdByUserId: 1,
        title: 'Call COO',
        description: null,
        priority: 'urgent',
        status: 'todo',
        dueDate: '2026-12-02',
        completedAt: null,
        createdAt: new Date('2026-12-01T11:00:00Z'),
      },
    ],
    opportunities: [
      {
        id: 100,
        primaryContactId: 10,
        ownerUserId: 1,
        name: 'Annual renewal',
        stage: 'proposal',
        amount: '1680000',
        currency: 'INR',
        createdAt: new Date('2026-11-01T00:00:00Z'),
      },
    ],
    opportunityAudit: [
      { id: 900, entityId: 100, actorEmail: 'a@x.com', summary: 'Updated to stage proposal.', createdAt: new Date('2026-11-15T00:00:00Z') },
      { id: 901, entityId: 999, actorEmail: 'a@x.com', summary: 'Other account opp', createdAt: new Date('2026-11-16T00:00:00Z') },
    ],
    memories: [
      {
        id: 3,
        interactionId: 1,
        createdByUserId: 1,
        memoryType: 'ai_inference',
        category: 'risk',
        content: 'Renewal blocked pending SLA report',
        sourceRef: 'AI extraction · call · Renewal escalation',
        confidence: 60,
        verified: false,
        createdAt: new Date('2026-12-01T10:06:00Z'),
      },
    ],
    userNames: new Map([
      [1, 'Asha Rao'],
      [2, 'Dev Iyer'],
    ]),
  };
}

describe('buildTimelineEvents', () => {
  const events = buildTimelineEvents(sources());
  const keys = events.map((e) => e.key);

  it('includes every source kind with lifecycle events', () => {
    expect(keys).toEqual(
      expect.arrayContaining([
        'interaction:1',
        'commitment:5:created',
        'commitment:5:completed',
        'commitment:6:created',
        'commitment:6:cancelled',
        'task:7:created',
        'opportunity:100:created',
        'opportunity:100:audit:900',
        'memory:3',
      ])
    );
  });

  it('ignores audit rows for opportunities not on this account', () => {
    expect(keys).not.toContain('opportunity:999:audit:901');
  });

  it('labels provenance and actors', () => {
    const proposed = events.find((e) => e.key === 'commitment:5:created')!;
    expect(proposed.event).toBe('proposed');
    expect(proposed.source).toMatch(/AI extraction/);
    expect(proposed.actor).toBe('Asha Rao');
    expect(proposed.meta['interactionSubject']).toBe('Renewal escalation');
    expect(events.find((e) => e.key === 'interaction:1')!.source).toBe('Call Summary Record');
    expect(events.find((e) => e.key === 'commitment:6:cancelled')!.body).toBe('Customer withdrew request');
  });

  it('inherits contact/opportunity links for memories from their interaction', () => {
    const mem = events.find((e) => e.key === 'memory:3')!;
    expect(mem.contactId).toBe(10);
    expect(mem.opportunityId).toBe(100);
  });
});

describe('filterTimeline', () => {
  const events = buildTimelineEvents(sources());

  it('sorts newest first', () => {
    const { items } = filterTimeline(events, {});
    const times = items.map((i) => i.occurredAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(items[0].key).toBe('commitment:5:completed');
  });

  it('filters by kind', () => {
    const { items } = filterTimeline(events, { kinds: ['task', 'memory'] });
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(['task', 'memory']));
  });

  it('filters by contact and opportunity', () => {
    expect(filterTimeline(events, { contactId: 10 }).items.every((i) => i.contactId === 10)).toBe(true);
    const byOpp = filterTimeline(events, { opportunityId: 100 }).items;
    expect(byOpp.map((i) => i.key)).toContain('task:7:created');
    expect(byOpp.map((i) => i.key)).not.toContain('commitment:6:created');
  });

  it('searches title, body, source, actor and raw interaction text case-insensitively', () => {
    expect(filterTimeline(events, { q: 'BENGALURU' }).items.map((i) => i.key)).toEqual(['interaction:1']);
    expect(filterTimeline(events, { q: 'dev iyer' }).total).toBeGreaterThan(0);
    expect(filterTimeline(events, { q: 'no such text' }).total).toBe(0);
  });

  it('limits results and reports truncation', () => {
    const r = filterTimeline(events, { limit: 2 });
    expect(r.items).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect(r.total).toBe(events.length);
  });
});
