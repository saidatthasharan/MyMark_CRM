import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Pencil, Plus, RotateCcw, Search, Sparkles, XCircle } from 'lucide-react';
import { apiRequest, formatDateShort } from '../../lib/api.ts';
import type {
  CommitmentRecord,
  ContactRecord,
  InteractionRecord,
  OpportunityRecord,
  TaskRecord,
  WorkspaceUser,
} from '../../types/crm.ts';
import {
  ErrorBanner,
  Modal,
  ReadOnlyNote,
  errorMessage,
  fullName,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from './shared.tsx';

type LedgerFilter = 'active' | 'overdue' | 'completed' | 'cancelled' | 'all';

const STATUS_STYLE: Record<CommitmentRecord['status'], { label: string; tone: string }> = {
  proposed: { label: 'Needs review', tone: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
  open: { label: 'Open', tone: 'text-slate-700 bg-slate-50 border-slate-200' },
  at_risk: { label: 'At risk', tone: 'text-amber-700 bg-amber-50 border-amber-200' },
  overdue: { label: 'Overdue', tone: 'text-red-700 bg-red-50 border-red-200' },
  completed: { label: 'Completed', tone: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  cancelled: { label: 'Cancelled', tone: 'text-slate-500 bg-slate-50 border-slate-200' },
};

const SOURCE_LABEL: Record<CommitmentRecord['source'], string> = {
  manual: 'Manual',
  ai_extraction: 'AI extraction',
  copilot: 'Copilot (approved)',
};

const isActive = (s: CommitmentRecord['status']) => s === 'open' || s === 'at_risk' || s === 'overdue';
const todayIso = () => new Date().toISOString().slice(0, 10);

export function CommitmentLedger({
  accountId,
  commitments,
  tasks,
  contacts,
  opportunities,
  interactions,
  canEdit,
  onChanged,
}: {
  accountId: number;
  commitments: CommitmentRecord[];
  tasks: TaskRecord[];
  contacts: ContactRecord[];
  opportunities: OpportunityRecord[];
  interactions: InteractionRecord[];
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<LedgerFilter>('active');
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<WorkspaceUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [action, setAction] = useState<{ mode: 'complete' | 'cancel' | 'dismiss'; commitment: CommitmentRecord } | null>(null);
  const [form, setForm] = useState<{ mode: 'create' } | { mode: 'edit'; commitment: CommitmentRecord } | null>(null);

  useEffect(() => {
    apiRequest<{ users: WorkspaceUser[] }>('/api/v1/users')
      .then((d) => setUsers(d.users))
      .catch(() => setUsers([])); // owner picker falls back to "me"; ledger still works
  }, []);

  const contactNames = useMemo(() => new Map(contacts.map((c) => [c.id, fullName(c)])), [contacts]);
  const oppNames = useMemo(() => new Map(opportunities.map((o) => [o.id, o.name])), [opportunities]);
  const interactionSubjects = useMemo(() => new Map(interactions.map((i) => [i.id, i.subject])), [interactions]);

  const proposed = commitments.filter((c) => c.status === 'proposed');
  const counts = {
    active: commitments.filter((c) => isActive(c.status)).length,
    overdue: commitments.filter((c) => c.status === 'overdue').length,
    completed: commitments.filter((c) => c.status === 'completed').length,
    cancelled: commitments.filter((c) => c.status === 'cancelled').length,
    all: commitments.filter((c) => c.status !== 'proposed').length,
  };

  const visible = commitments
    .filter((c) => c.status !== 'proposed')
    .filter((c) =>
      filter === 'all' ? true : filter === 'active' ? isActive(c.status) : c.status === filter
    )
    .filter((c) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return [c.title, c.description, c.sourceQuote, c.completionEvidence, c.cancelReason, c.ownerName, c.promisedBy]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });

  const patch = async (c: CommitmentRecord, body: Record<string, unknown>) => {
    setBusyId(c.id);
    setError(null);
    try {
      await apiRequest(`/api/v1/commitments/${c.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      await onChanged();
    } catch (err) {
      setError(errorMessage(err, 'Could not update the commitment.'));
    } finally {
      setBusyId(null);
    }
  };

  const linkLine = (c: CommitmentRecord) =>
    [
      c.contactId != null && contactNames.get(c.contactId) ? `with ${contactNames.get(c.contactId)}` : null,
      c.opportunityId != null && oppNames.get(c.opportunityId) ? `deal: ${oppNames.get(c.opportunityId)}` : null,
      c.interactionId != null && interactionSubjects.get(c.interactionId) ? `from “${interactionSubjects.get(c.interactionId)}”` : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} />}

      {proposed.length > 0 && (
        <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              AI-detected promises awaiting review <span className="font-mono">({proposed.length})</span>
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            These were extracted automatically from logged interactions. They are not tracked as commitments until someone confirms them.
          </p>
          <ul className="divide-y divide-indigo-100">
            {proposed.map((c) => (
              <li key={c.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-slate-900">{c.title}</p>
                  <p className="text-xs text-slate-500">
                    Suggested due {formatDateShort(c.dueDate)}
                    {linkLine(c) && <> · {linkLine(c)}</>}
                  </p>
                  {c.sourceQuote && <p className="text-xs text-slate-600 italic">“{c.sourceQuote}”</p>}
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" disabled={busyId === c.id} onClick={() => setForm({ mode: 'edit', commitment: c })} className={secondaryButton}>
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button type="button" disabled={busyId === c.id} onClick={() => setAction({ mode: 'dismiss', commitment: c })} className={secondaryButton}>
                      Dismiss
                    </button>
                    <button type="button" disabled={busyId === c.id} onClick={() => patch(c, { status: 'open' })} className={primaryButton}>
                      Confirm
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">Commitment ledger</h2>
            <p className="text-xs text-slate-500 mt-0.5">Every promise with an owner, a due date and evidence of delivery.</p>
          </div>
          {canEdit ? (
            <button type="button" onClick={() => setForm({ mode: 'create' })} className={secondaryButton}>
              <Plus className="w-3.5 h-3.5" />
              New commitment
            </button>
          ) : (
            <ReadOnlyNote>View only</ReadOnlyNote>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full" role="group" aria-label="Filter by status">
            {(['active', 'overdue', 'completed', 'cancelled', 'all'] as LedgerFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap capitalize cursor-pointer ${
                  filter === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f} <span className="font-mono">{counts[f]}</span>
              </button>
            ))}
          </div>
          <div className="relative sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search commitments"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search commitments…"
              className={`${inputClass} pl-9`}
            />
          </div>
        </div>

        {visible.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {commitments.length === 0
              ? 'No commitments yet. Record promises made to this customer so nothing slips.'
              : 'No commitments match this view.'}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visible.map((c) => {
              const st = STATUS_STYLE[c.status];
              return (
                <li key={c.id} className="py-4 flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-1.5 py-0.5 text-[11px] font-medium border rounded ${st.tone}`}>{st.label}</span>
                      <p className="text-sm font-medium text-slate-900">{c.title}</p>
                    </div>
                    <p className="text-xs text-slate-500">
                      Owner {c.ownerName ?? c.promisedBy} ·{' '}
                      <span className={c.status === 'overdue' ? 'text-red-600 font-medium' : ''}>Due {formatDateShort(c.dueDate)}</span> · Source:{' '}
                      {SOURCE_LABEL[c.source] ?? c.source}
                    </p>
                    {linkLine(c) && <p className="text-xs text-slate-500">{linkLine(c)}</p>}
                    {c.sourceQuote && <p className="text-xs text-slate-600 italic">“{c.sourceQuote}”</p>}
                    {c.status === 'completed' && c.completionEvidence && (
                      <p className="text-xs text-emerald-800">
                        Completed {formatDateShort(c.completedAt)} — {c.completionEvidence}
                      </p>
                    )}
                    {c.status === 'cancelled' && c.cancelReason && <p className="text-xs text-slate-500">Cancelled — {c.cancelReason}</p>}
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isActive(c.status) && (
                        <>
                          <button type="button" disabled={busyId === c.id} onClick={() => setForm({ mode: 'edit', commitment: c })} className={secondaryButton}>
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          {c.status === 'at_risk' ? (
                            <button type="button" disabled={busyId === c.id} onClick={() => patch(c, { status: 'open' })} className={secondaryButton}>
                              Clear risk
                            </button>
                          ) : (
                            c.status === 'open' && (
                              <button type="button" disabled={busyId === c.id} onClick={() => patch(c, { status: 'at_risk' })} className={secondaryButton}>
                                Flag at risk
                              </button>
                            )
                          )}
                          <button type="button" disabled={busyId === c.id} onClick={() => setAction({ mode: 'cancel', commitment: c })} className={secondaryButton}>
                            <XCircle className="w-3.5 h-3.5" />
                            Cancel
                          </button>
                          <button type="button" disabled={busyId === c.id} onClick={() => setAction({ mode: 'complete', commitment: c })} className={secondaryButton}>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Complete
                          </button>
                        </>
                      )}
                      {(c.status === 'completed' || c.status === 'cancelled') && (
                        <button type="button" disabled={busyId === c.id} onClick={() => patch(c, { status: 'open' })} className={secondaryButton}>
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reopen
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">Account tasks</h2>
        {tasks.length === 0 ? (
          <p className="py-6 text-sm text-slate-500">No tasks linked to this account.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {tasks.map((t) => (
              <li key={t.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                <span className={t.status === 'done' ? 'line-through text-slate-400' : 'text-slate-900'}>{t.title}</span>
                <span className="text-xs text-slate-500 shrink-0 capitalize">
                  {t.priority} · {t.status.replace('_', ' ')} · due {formatDateShort(t.dueDate)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {action && (
        <CommitmentActionModal
          mode={action.mode}
          commitment={action.commitment}
          onClose={() => setAction(null)}
          onDone={async () => {
            setAction(null);
            await onChanged();
          }}
        />
      )}
      {form && (
        <CommitmentFormModal
          accountId={accountId}
          commitment={form.mode === 'edit' ? form.commitment : null}
          users={users}
          contacts={contacts}
          opportunities={opportunities}
          onClose={() => setForm(null)}
          onDone={async () => {
            setForm(null);
            await onChanged();
          }}
        />
      )}
    </div>
  );
}

export function CommitmentActionModal({
  mode,
  commitment,
  onClose,
  onDone,
}: {
  mode: 'complete' | 'cancel' | 'dismiss';
  commitment: CommitmentRecord;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = {
    complete: { title: 'Complete commitment', label: 'What was delivered? (required)', placeholder: 'e.g. Sent revised GST addendum to Srinivas on 12 Dec', button: 'Mark completed' },
    cancel: { title: 'Cancel commitment', label: 'Why is it cancelled? (required)', placeholder: 'e.g. Customer withdrew the request', button: 'Cancel commitment' },
    dismiss: { title: 'Dismiss AI suggestion', label: 'Why is this not a real commitment? (required)', placeholder: 'e.g. Customer was speaking hypothetically', button: 'Dismiss' },
  }[mode];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setError('Please add a short note.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/commitments/${commitment.id}`, {
        method: 'PATCH',
        body: JSON.stringify(
          mode === 'complete'
            ? { status: 'completed', completionEvidence: text.trim() }
            : { status: 'cancelled', cancelReason: text.trim() }
        ),
      });
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={copy.title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-slate-900 font-medium">{commitment.title}</p>
        {error && <ErrorBanner message={error} />}
        <label className="block">
          <span className={labelClass}>{copy.label}</span>
          <textarea autoFocus required rows={3} maxLength={400} className={inputClass} placeholder={copy.placeholder} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
            Back
          </button>
          <button type="submit" disabled={saving} className={primaryButton}>
            {saving ? 'Saving…' : copy.button}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CommitmentFormModal({
  accountId,
  commitment,
  users,
  contacts,
  opportunities,
  onClose,
  onDone,
}: {
  accountId: number;
  commitment: CommitmentRecord | null;
  users: WorkspaceUser[];
  contacts: ContactRecord[];
  opportunities: OpportunityRecord[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [title, setTitle] = useState(commitment?.title ?? '');
  const [dueDate, setDueDate] = useState(commitment?.dueDate ?? todayIso());
  const [ownerUserId, setOwnerUserId] = useState(commitment?.ownerUserId ? String(commitment.ownerUserId) : '');
  const [contactId, setContactId] = useState(commitment?.contactId ? String(commitment.contactId) : '');
  const [opportunityId, setOpportunityId] = useState(commitment?.opportunityId ? String(commitment.opportunityId) : '');
  const [description, setDescription] = useState(commitment?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      setError('Title must be at least 3 characters.');
      return;
    }
    setSaving(true);
    setError(null);
    const links = {
      contactId: contactId ? Number(contactId) : null,
      opportunityId: opportunityId ? Number(opportunityId) : null,
      ...(ownerUserId ? { ownerUserId: Number(ownerUserId) } : {}),
    };
    try {
      if (commitment) {
        await apiRequest(`/api/v1/commitments/${commitment.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: title.trim(), dueDate, ...links }),
        });
      } else {
        await apiRequest('/api/v1/commitments', {
          method: 'POST',
          body: JSON.stringify({ accountId, title: title.trim(), dueDate, description: description.trim() || undefined, ...links }),
        });
      }
      await onDone();
    } catch (err) {
      setError(errorMessage(err, 'Could not save the commitment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={commitment ? 'Edit commitment' : 'New commitment'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        {error && <ErrorBanner message={error} />}
        <label className="block">
          <span className={labelClass}>What was promised</span>
          <input autoFocus required minLength={3} maxLength={200} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Send revised proposal" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelClass}>Due date</span>
            <input type="date" required className={inputClass} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <label>
            <span className={labelClass}>Owner</span>
            <select className={inputClass} value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
              <option value="">{commitment ? 'Keep current owner' : 'Me'}</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelClass}>Stakeholder (optional)</span>
            <select className={inputClass} value={contactId} onChange={(e) => setContactId(e.target.value)}>
              <option value="">None</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {fullName(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelClass}>Opportunity (optional)</span>
            <select className={inputClass} value={opportunityId} onChange={(e) => setOpportunityId(e.target.value)}>
              <option value="">None</option>
              {opportunities.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!commitment && (
          <label className="block">
            <span className={labelClass}>Details (optional)</span>
            <textarea rows={2} maxLength={500} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={saving} className={primaryButton}>
            {saving ? 'Saving…' : commitment ? 'Save changes' : 'Add commitment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
