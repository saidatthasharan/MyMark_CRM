/**
 * Unified customer timeline (Release 2, capability 1).
 * Pure functions: turns already-authorised, tenant-scoped rows into timeline events,
 * then filters, searches, sorts and limits them. Unit-tested in tests/unit/timeline.test.ts.
 */

export const TIMELINE_KINDS = ['interaction', 'commitment', 'task', 'opportunity', 'memory'] as const;
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export interface TimelineEvent {
  /** Stable unique key, e.g. "commitment:12:completed" */
  key: string;
  kind: TimelineKind;
  event: 'logged' | 'created' | 'proposed' | 'completed' | 'cancelled' | 'stage_changed' | 'recorded';
  recordId: number;
  occurredAt: string; // ISO timestamp
  title: string;
  body: string | null;
  /** Where the information came from (provenance), e.g. "Call Summary Record", "AI extraction", "Manual entry". */
  source: string;
  actor: string | null;
  contactId: number | null;
  opportunityId: number | null;
  status: string | null;
  meta: Record<string, string | number | boolean | null>;
}

type Dateish = Date | string | null | undefined;
const iso = (d: Dateish): string | null => {
  if (!d) return null;
  const v = d instanceof Date ? d : new Date(d);
  return Number.isNaN(v.getTime()) ? null : v.toISOString();
};

export interface TimelineSources {
  interactions: Array<{
    id: number;
    contactId: number | null;
    opportunityId: number | null;
    ownerUserId: number | null;
    channel: string;
    subject: string;
    rawContent: string;
    extractedSummary: string | null;
    sentiment: string;
    originalLanguage: string;
    provenanceSource: string;
    consentVerified: boolean;
    occurredAt: Dateish;
  }>;
  commitments: Array<{
    id: number;
    contactId: number | null;
    opportunityId: number | null;
    interactionId: number | null;
    ownerUserId: number | null;
    title: string;
    dueDate: string;
    status: string;
    source: string;
    sourceQuote: string | null;
    completionEvidence: string | null;
    cancelReason: string | null;
    completedAt: Dateish;
    createdAt: Dateish;
    updatedAt: Dateish;
  }>;
  tasks: Array<{
    id: number;
    contactId: number | null;
    opportunityId: number | null;
    assigneeUserId: number | null;
    createdByUserId: number | null;
    title: string;
    description: string | null;
    priority: string;
    status: string;
    dueDate: string;
    completedAt: Dateish;
    createdAt: Dateish;
  }>;
  opportunities: Array<{
    id: number;
    primaryContactId: number | null;
    ownerUserId: number | null;
    name: string;
    stage: string;
    amount: string;
    currency: string;
    createdAt: Dateish;
  }>;
  /** audit_logs rows with entityType 'opportunity' and action 'opportunity.updated' */
  opportunityAudit: Array<{
    id: number;
    entityId: number | null;
    actorEmail: string;
    summary: string;
    createdAt: Dateish;
  }>;
  memories: Array<{
    id: number;
    interactionId: number | null;
    createdByUserId: number | null;
    memoryType: string;
    category: string;
    content: string;
    sourceRef: string;
    confidence: number;
    verified: boolean;
    createdAt: Dateish;
  }>;
  /** userId -> display name */
  userNames: Map<number, string>;
}

const COMMITMENT_SOURCE_LABEL: Record<string, string> = {
  manual: 'Manual entry',
  ai_extraction: 'AI extraction (needs review)',
  copilot: 'AI Copilot proposal (approved by user)',
};

export function buildTimelineEvents(src: TimelineSources): TimelineEvent[] {
  const name = (id: number | null | undefined) => (id != null ? (src.userNames.get(id) ?? null) : null);
  const out: TimelineEvent[] = [];
  const interactionById = new Map(src.interactions.map((i) => [i.id, i]));

  for (const i of src.interactions) {
    const at = iso(i.occurredAt);
    if (!at) continue;
    out.push({
      key: `interaction:${i.id}`,
      kind: 'interaction',
      event: 'logged',
      recordId: i.id,
      occurredAt: at,
      title: i.subject,
      body: i.extractedSummary || i.rawContent,
      source: i.provenanceSource,
      actor: name(i.ownerUserId),
      contactId: i.contactId,
      opportunityId: i.opportunityId,
      status: null,
      meta: {
        channel: i.channel,
        sentiment: i.sentiment,
        language: i.originalLanguage,
        consentVerified: i.consentVerified,
        rawContent: i.rawContent,
      },
    });
  }

  for (const c of src.commitments) {
    const created = iso(c.createdAt);
    const fromInteraction = c.interactionId != null ? interactionById.get(c.interactionId) : undefined;
    const base = {
      kind: 'commitment' as const,
      recordId: c.id,
      actor: name(c.ownerUserId),
      contactId: c.contactId,
      opportunityId: c.opportunityId,
      status: c.status,
      meta: {
        dueDate: c.dueDate,
        commitmentSource: c.source,
        interactionId: c.interactionId,
        interactionSubject: fromInteraction?.subject ?? null,
      },
    };
    if (created) {
      out.push({
        ...base,
        key: `commitment:${c.id}:created`,
        event: c.source === 'ai_extraction' ? 'proposed' : 'created',
        occurredAt: created,
        title: c.title,
        body: c.sourceQuote ? `“${c.sourceQuote}”` : null,
        source: COMMITMENT_SOURCE_LABEL[c.source] ?? c.source,
      });
    }
    const completed = iso(c.completedAt);
    if (c.status === 'completed' && completed) {
      out.push({
        ...base,
        key: `commitment:${c.id}:completed`,
        event: 'completed',
        occurredAt: completed,
        title: `Completed: ${c.title}`,
        body: c.completionEvidence,
        source: 'Commitment ledger',
      });
    }
    const updated = iso(c.updatedAt);
    if (c.status === 'cancelled' && updated) {
      out.push({
        ...base,
        key: `commitment:${c.id}:cancelled`,
        event: 'cancelled',
        occurredAt: updated,
        title: `Cancelled: ${c.title}`,
        body: c.cancelReason,
        source: 'Commitment ledger',
      });
    }
  }

  for (const t of src.tasks) {
    const created = iso(t.createdAt);
    const base = {
      kind: 'task' as const,
      recordId: t.id,
      contactId: t.contactId,
      opportunityId: t.opportunityId,
      status: t.status,
      meta: { priority: t.priority, dueDate: t.dueDate },
    };
    if (created) {
      out.push({
        ...base,
        key: `task:${t.id}:created`,
        event: 'created',
        occurredAt: created,
        title: t.title,
        body: t.description,
        source: 'Task',
        actor: name(t.createdByUserId) ?? name(t.assigneeUserId),
      });
    }
    const completed = iso(t.completedAt);
    if (t.status === 'done' && completed) {
      out.push({
        ...base,
        key: `task:${t.id}:completed`,
        event: 'completed',
        occurredAt: completed,
        title: `Completed: ${t.title}`,
        body: null,
        source: 'Task',
        actor: name(t.assigneeUserId),
      });
    }
  }

  const oppById = new Map(src.opportunities.map((o) => [o.id, o]));
  for (const o of src.opportunities) {
    const created = iso(o.createdAt);
    if (!created) continue;
    out.push({
      key: `opportunity:${o.id}:created`,
      kind: 'opportunity',
      event: 'created',
      recordId: o.id,
      occurredAt: created,
      title: `Opportunity created: ${o.name}`,
      body: null,
      source: 'Pipeline',
      actor: name(o.ownerUserId),
      contactId: o.primaryContactId,
      opportunityId: o.id,
      status: o.stage,
      meta: { amount: o.amount, currency: o.currency },
    });
  }
  for (const a of src.opportunityAudit) {
    const at = iso(a.createdAt);
    const opp = a.entityId != null ? oppById.get(a.entityId) : undefined;
    if (!at || !opp) continue;
    out.push({
      key: `opportunity:${opp.id}:audit:${a.id}`,
      kind: 'opportunity',
      event: 'stage_changed',
      recordId: opp.id,
      occurredAt: at,
      title: `Opportunity updated: ${opp.name}`,
      body: a.summary,
      source: 'Audit log',
      actor: a.actorEmail,
      contactId: opp.primaryContactId,
      opportunityId: opp.id,
      status: null,
      meta: {},
    });
  }

  for (const m of src.memories) {
    const at = iso(m.createdAt);
    if (!at) continue;
    const fromInteraction = m.interactionId != null ? interactionById.get(m.interactionId) : undefined;
    out.push({
      key: `memory:${m.id}`,
      kind: 'memory',
      event: 'recorded',
      recordId: m.id,
      occurredAt: at,
      title: m.content,
      body: null,
      source: m.sourceRef,
      actor: name(m.createdByUserId),
      contactId: fromInteraction?.contactId ?? null,
      opportunityId: fromInteraction?.opportunityId ?? null,
      status: m.verified ? 'verified' : 'unverified',
      meta: { memoryType: m.memoryType, category: m.category, confidence: m.confidence },
    });
  }

  return out;
}

export interface TimelineFilters {
  kinds?: TimelineKind[];
  contactId?: number;
  opportunityId?: number;
  q?: string;
  limit?: number;
}

export function filterTimeline(events: TimelineEvent[], f: TimelineFilters) {
  const q = f.q?.trim().toLowerCase();
  const kinds = f.kinds && f.kinds.length > 0 ? new Set(f.kinds) : null;
  const matched = events.filter((e) => {
    if (kinds && !kinds.has(e.kind)) return false;
    if (f.contactId != null && e.contactId !== f.contactId) return false;
    if (f.opportunityId != null && e.opportunityId !== f.opportunityId) return false;
    if (q) {
      const raw = typeof e.meta['rawContent'] === 'string' ? (e.meta['rawContent'] as string) : '';
      const hay = `${e.title}\n${e.body ?? ''}\n${e.source}\n${e.actor ?? ''}\n${raw}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  matched.sort((a, b) => (a.occurredAt === b.occurredAt ? (a.key < b.key ? 1 : -1) : a.occurredAt < b.occurredAt ? 1 : -1));
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  return { items: matched.slice(0, limit), total: matched.length, truncated: matched.length > limit };
}
