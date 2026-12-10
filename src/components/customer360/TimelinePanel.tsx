import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Brain, CheckSquare, Handshake, Kanban, MessageSquare, Search } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import type { ContactRecord, OpportunityRecord, TimelineItem, TimelineKind, TimelineResponse } from '../../types/crm.ts';
import { ErrorBanner, errorMessage, formatDateTime, fullName, inputClass } from './shared.tsx';

const KIND_META: Record<TimelineKind, { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  interaction: { label: 'Interactions', icon: MessageSquare, tone: 'text-slate-700 bg-slate-100' },
  commitment: { label: 'Commitments', icon: Handshake, tone: 'text-emerald-700 bg-emerald-50' },
  task: { label: 'Tasks', icon: CheckSquare, tone: 'text-sky-700 bg-sky-50' },
  opportunity: { label: 'Deals', icon: Kanban, tone: 'text-amber-700 bg-amber-50' },
  memory: { label: 'Memory', icon: Brain, tone: 'text-indigo-700 bg-indigo-50' },
};

const EVENT_LABELS: Record<TimelineItem['event'], string> = {
  logged: 'Logged',
  created: 'Created',
  proposed: 'Proposed by AI',
  completed: 'Completed',
  cancelled: 'Cancelled',
  stage_changed: 'Updated',
  recorded: 'Recorded',
};

const ALL_KINDS = Object.keys(KIND_META) as TimelineKind[];

export function TimelinePanel({
  accountId,
  contacts,
  opportunities,
  refreshKey,
  canLogInteraction,
  onLogInteraction,
}: {
  accountId: number;
  contacts: ContactRecord[];
  opportunities: OpportunityRecord[];
  refreshKey: number;
  canLogInteraction: boolean;
  onLogInteraction: () => void;
}) {
  const [kinds, setKinds] = useState<TimelineKind[]>([]);
  const [contactId, setContactId] = useState('');
  const [opportunityId, setOpportunityId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState<TimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    const t = setTimeout(() => setQ(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (kinds.length) params.set('types', kinds.join(','));
    if (contactId) params.set('contactId', contactId);
    if (opportunityId) params.set('opportunityId', opportunityId);
    if (q) params.set('q', q);
    try {
      setData(await apiRequest<TimelineResponse>(`/api/v1/accounts/${accountId}/timeline?${params.toString()}`));
    } catch (err) {
      setError(errorMessage(err, 'Could not load the timeline.'));
    } finally {
      setLoading(false);
    }
  }, [accountId, kinds, contactId, opportunityId, q]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const contactNames = useMemo(() => new Map(contacts.map((c) => [c.id, fullName(c)])), [contacts]);
  const oppNames = useMemo(() => new Map(opportunities.map((o) => [o.id, o.name])), [opportunities]);
  const filtersActive = kinds.length > 0 || !!contactId || !!opportunityId || !!q;

  const toggleKind = (k: TimelineKind) =>
    setKinds((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  const clearFilters = () => {
    setKinds([]);
    setContactId('');
    setOpportunityId('');
    setSearchInput('');
    setQ('');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900">Customer timeline</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Every interaction, commitment, task, deal change and memory — with its source.
          </p>
        </div>
        {data && (
          <span className="text-xs text-slate-500 font-mono tabular-nums" aria-live="polite">
            {data.total} {data.total === 1 ? 'event' : 'events'}
          </span>
        )}
      </div>

      {/* Filters */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by type">
          {ALL_KINDS.map((k) => {
            const active = kinds.includes(k);
            const Icon = KIND_META[k].icon;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                onClick={() => toggleKind(k)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                  active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {KIND_META[k].label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search timeline"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search this customer's history…"
              className={`${inputClass} pl-9`}
            />
          </div>
          <select aria-label="Filter by stakeholder" value={contactId} onChange={(e) => setContactId(e.target.value)} className={inputClass}>
            <option value="">All stakeholders</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {fullName(c)}
              </option>
            ))}
          </select>
          <select aria-label="Filter by opportunity" value={opportunityId} onChange={(e) => setOpportunityId(e.target.value)} className={inputClass}>
            <option value="">All opportunities</option>
            {opportunities.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading && !data ? (
        <div className="py-10 text-center text-sm text-slate-400">Loading timeline…</div>
      ) : data && data.items.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          {filtersActive ? (
            <>
              <p className="text-sm text-slate-500">No events match these filters.</p>
              <button type="button" onClick={clearFilters} className="text-xs font-medium text-slate-900 underline cursor-pointer">
                Clear filters
              </button>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-500">Nothing has happened with this customer yet.</p>
              {canLogInteraction && (
                <button type="button" onClick={onLogInteraction} className="text-xs font-medium text-slate-900 underline cursor-pointer">
                  Log the first call, meeting or message
                </button>
              )}
            </>
          )}
        </div>
      ) : data ? (
        <ol className={`relative space-y-0 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {data.items.map((item) => {
            const meta = KIND_META[item.kind];
            const Icon = meta.icon;
            const raw = typeof item.meta['rawContent'] === 'string' ? (item.meta['rawContent'] as string) : null;
            const isOpen = expanded.has(item.key);
            const contactName = item.contactId != null ? contactNames.get(item.contactId) : undefined;
            const oppName = item.opportunityId != null && item.kind !== 'opportunity' ? oppNames.get(item.opportunityId) : undefined;
            const aiOrigin = item.event === 'proposed' || item.meta['memoryType'] === 'ai_inference';
            return (
              <li key={item.key} className="flex gap-3 py-3.5 border-b border-slate-100 last:border-0">
                <span className={`mt-0.5 w-7 h-7 shrink-0 rounded-lg flex items-center justify-center ${meta.tone}`} aria-hidden="true">
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">{EVENT_LABELS[item.event]}</span>
                    {item.kind === 'interaction' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{String(item.meta['channel'] ?? '').replace('_', ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono uppercase">{String(item.meta['language'] ?? '')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{String(item.meta['sentiment'] ?? '')}</span>
                      </>
                    )}
                    {item.kind === 'memory' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className={item.status === 'verified' ? 'text-emerald-700' : 'text-indigo-700'}>
                          {item.status === 'verified' ? 'Verified' : 'Unverified AI inference'}
                        </span>
                      </>
                    )}
                    {item.kind === 'commitment' && item.meta['dueDate'] && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Due {String(item.meta['dueDate'])}</span>
                      </>
                    )}
                    <span className="ml-auto font-mono tabular-nums">{formatDateTime(item.occurredAt)}</span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 break-words">{item.title}</p>
                  {item.body && <p className="text-sm text-slate-700 leading-relaxed break-words">{item.body}</p>}
                  {raw && raw !== item.body && (
                    <div>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpanded((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.key)) next.delete(item.key);
                            else next.add(item.key);
                            return next;
                          })
                        }
                        className="text-xs text-slate-500 hover:text-slate-900 underline cursor-pointer"
                      >
                        {isOpen ? 'Hide original text' : 'Show original text'}
                      </button>
                      {isOpen && <p className="mt-1.5 text-xs text-slate-600 bg-slate-50 p-3 rounded-lg leading-relaxed whitespace-pre-wrap">{raw}</p>}
                    </div>
                  )}
                  <p className="text-xs text-slate-500">
                    <span className={aiOrigin ? 'text-indigo-700' : ''}>Source: {item.source}</span>
                    {item.actor && <> · by {item.actor}</>}
                    {contactName && <> · with {contactName}</>}
                    {oppName && <> · deal: {oppName}</>}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      {data?.truncated && (
        <p className="text-xs text-slate-500">Showing the {data.items.length} most recent events. Use filters or search to narrow down.</p>
      )}
    </div>
  );
}
