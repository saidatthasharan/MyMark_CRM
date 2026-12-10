import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import { apiRequest, formatDateShort } from '../../lib/api.ts';
import type { ContactRelationshipRecord, RelationshipType, StakeholderRecord } from '../../types/crm.ts';
import {
  ErrorBanner,
  Modal,
  RELATIONSHIP_LABELS,
  ROLE_LABELS,
  ReadOnlyNote,
  STRENGTH_LABELS,
  errorMessage,
  fullName,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from './shared.tsx';

const ROLE_ORDER = ['decision_maker', 'approver', 'champion', 'influencer', 'buyer', 'detractor', 'stakeholder'];

const SENTIMENT_TONE: Record<string, string> = {
  positive: 'text-emerald-700',
  neutral: 'text-slate-600',
  cautious: 'text-amber-700',
  negative: 'text-red-600',
};
const STRENGTH_TONE: Record<string, string> = {
  strong: 'text-emerald-700',
  moderate: 'text-slate-700',
  weak: 'text-amber-700',
  unknown: 'text-slate-400',
};

export function StakeholderMap({
  accountId,
  refreshKey,
  canEdit,
  onAddStakeholder,
  onChanged,
}: {
  accountId: number;
  refreshKey: number;
  canEdit: boolean;
  onAddStakeholder: () => void;
  onChanged: () => void;
}) {
  const [stakeholders, setStakeholders] = useState<StakeholderRecord[]>([]);
  const [relationships, setRelationships] = useState<ContactRelationshipRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState<StakeholderRecord | null>(null);
  const [addingRelationship, setAddingRelationship] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ stakeholders: StakeholderRecord[]; relationships: ContactRelationshipRecord[] }>(
        `/api/v1/accounts/${accountId}/stakeholders`
      );
      setStakeholders(data.stakeholders);
      setRelationships(data.relationships);
    } catch (err) {
      setError(errorMessage(err, 'Could not load stakeholders.'));
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const byId = useMemo(() => new Map(stakeholders.map((s) => [s.id, s])), [stakeholders]);
  const groups = useMemo(
    () =>
      ROLE_ORDER.map((role) => ({ role, people: stakeholders.filter((s) => s.relationshipRole === role) })).filter(
        (g) => g.people.length > 0
      ),
    [stakeholders]
  );

  const removeRelationship = async (id: number) => {
    setActionError(null);
    try {
      await apiRequest(`/api/v1/relationships/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setActionError(errorMessage(err, 'Could not remove the relationship.'));
    }
  };

  const linksFor = (id: number) =>
    relationships
      .filter((r) => r.fromContactId === id)
      .map((r) => `${RELATIONSHIP_LABELS[r.relationshipType]} ${byId.get(r.toContactId) ? fullName(byId.get(r.toContactId)!) : 'unknown'}`);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">Stakeholder map</h2>
            <p className="text-xs text-slate-500 mt-0.5">Who decides, who influences, and how strong our relationship is.</p>
          </div>
          {canEdit ? (
            <button type="button" onClick={onAddStakeholder} className={secondaryButton}>
              <UserPlus className="w-3.5 h-3.5" />
              Add stakeholder
            </button>
          ) : (
            <ReadOnlyNote>View only</ReadOnlyNote>
          )}
        </div>

        {error && <ErrorBanner message={error} onRetry={load} />}
        {actionError && <ErrorBanner message={actionError} />}

        {loading && stakeholders.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">Loading stakeholders…</p>
        ) : !error && stakeholders.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-sm text-slate-500">No stakeholders mapped yet. Start with the decision-maker and your champion.</p>
            {canEdit && (
              <button type="button" onClick={onAddStakeholder} className="text-xs font-medium text-slate-900 underline cursor-pointer">
                Add the first stakeholder
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {groups.map((g) => (
              <section key={g.role} aria-label={ROLE_LABELS[g.role]}>
                <h3 className="text-xs font-medium text-slate-500 mb-2">
                  {ROLE_LABELS[g.role]} <span className="font-mono">({g.people.length})</span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {g.people.map((s) => {
                    const links = linksFor(s.id);
                    return (
                      <div key={s.id} className="border border-slate-200 rounded-lg p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {fullName(s)}
                              {s.isPrimary && <span className="ml-1.5 text-xs font-normal text-slate-500">· Primary</span>}
                            </p>
                            <p className="text-xs text-slate-600 truncate">
                              {s.jobTitle || 'Title not recorded'}
                              {s.department ? ` · ${s.department}` : ''}
                            </p>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setEditing(s)}
                              aria-label={`Edit ${fullName(s)}`}
                              className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <dl className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <dt className="text-slate-500">Influence</dt>
                            <dd className="font-medium text-slate-900 capitalize">{s.influenceLevel}</dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Sentiment</dt>
                            <dd className={`font-medium capitalize ${SENTIMENT_TONE[s.sentiment] ?? ''}`}>{s.sentiment}</dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Relationship</dt>
                            <dd className={`font-medium ${STRENGTH_TONE[s.relationshipStrength] ?? ''}`}>
                              {STRENGTH_LABELS[s.relationshipStrength] ?? s.relationshipStrength}
                            </dd>
                          </div>
                        </dl>
                        <p className="text-xs text-slate-500">
                          {s.interactionCount > 0
                            ? `${s.interactionCount} logged ${s.interactionCount === 1 ? 'interaction' : 'interactions'} · last ${formatDateShort(s.lastInteractionAt)}`
                            : 'No logged interactions yet'}
                        </p>
                        {links.length > 0 && (
                          <ul className="text-xs text-slate-700 space-y-0.5">
                            {links.map((l) => (
                              <li key={l} className="inline-flex items-center gap-1 mr-3">
                                <ArrowRight className="w-3 h-3 text-slate-400" aria-hidden="true" />
                                {l}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {stakeholders.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">Relationships</h2>
              <p className="text-xs text-slate-500 mt-0.5">Reporting lines and influence between stakeholders.</p>
            </div>
            {canEdit && stakeholders.length >= 2 && (
              <button type="button" onClick={() => setAddingRelationship(true)} className={secondaryButton}>
                <Plus className="w-3.5 h-3.5" />
                Add relationship
              </button>
            )}
          </div>
          {relationships.length === 0 ? (
            <p className="py-4 text-sm text-slate-500">
              {stakeholders.length < 2
                ? 'Add at least two stakeholders to map how they relate.'
                : 'No relationships mapped yet — for example, who reports to the decision-maker.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {relationships.map((r) => {
                const from = byId.get(r.fromContactId);
                const to = byId.get(r.toContactId);
                return (
                  <li key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-slate-900">
                        <span className="font-medium">{from ? fullName(from) : 'Unknown'}</span>{' '}
                        <span className="text-slate-500">{RELATIONSHIP_LABELS[r.relationshipType]}</span>{' '}
                        <span className="font-medium">{to ? fullName(to) : 'Unknown'}</span>
                      </p>
                      {r.notes && <p className="text-xs text-slate-500 mt-0.5">{r.notes}</p>}
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => removeRelationship(r.id)}
                        aria-label="Remove relationship"
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {editing && (
        <EditStakeholderModal
          stakeholder={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
            onChanged();
          }}
        />
      )}
      {addingRelationship && (
        <AddRelationshipModal
          accountId={accountId}
          stakeholders={stakeholders}
          onClose={() => setAddingRelationship(false)}
          onSaved={async () => {
            setAddingRelationship(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

function EditStakeholderModal({
  stakeholder,
  onClose,
  onSaved,
}: {
  stakeholder: StakeholderRecord;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    jobTitle: stakeholder.jobTitle ?? '',
    department: stakeholder.department ?? '',
    relationshipRole: stakeholder.relationshipRole,
    influenceLevel: stakeholder.influenceLevel,
    sentiment: stakeholder.sentiment,
    relationshipStrength: stakeholder.relationshipStrength,
    isPrimary: stakeholder.isPrimary,
    notes: stakeholder.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/contacts/${stakeholder.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...form,
          jobTitle: form.jobTitle.trim() || null,
          department: form.department.trim() || null,
          notes: form.notes.trim() || null,
        }),
      });
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, 'Could not save changes.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Edit ${fullName(stakeholder)}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        {error && <ErrorBanner message={error} />}
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelClass}>Job title</span>
            <input className={inputClass} value={form.jobTitle} maxLength={80} onChange={(e) => set('jobTitle', e.target.value)} />
          </label>
          <label>
            <span className={labelClass}>Department</span>
            <input className={inputClass} value={form.department} maxLength={80} onChange={(e) => set('department', e.target.value)} />
          </label>
          <label>
            <span className={labelClass}>Buying role</span>
            <select className={inputClass} value={form.relationshipRole} onChange={(e) => set('relationshipRole', e.target.value as typeof form.relationshipRole)}>
              {ROLE_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelClass}>Influence</span>
            <select className={inputClass} value={form.influenceLevel} onChange={(e) => set('influenceLevel', e.target.value as typeof form.influenceLevel)}>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <label>
            <span className={labelClass}>Sentiment</span>
            <select className={inputClass} value={form.sentiment} onChange={(e) => set('sentiment', e.target.value as typeof form.sentiment)}>
              <option value="positive">Positive</option>
              <option value="neutral">Neutral</option>
              <option value="cautious">Cautious</option>
              <option value="negative">Negative</option>
            </select>
          </label>
          <label>
            <span className={labelClass}>Our relationship</span>
            <select
              className={inputClass}
              value={form.relationshipStrength}
              onChange={(e) => set('relationshipStrength', e.target.value as typeof form.relationshipStrength)}
            >
              {Object.entries(STRENGTH_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          <span className={labelClass}>Notes</span>
          <textarea className={inputClass} rows={3} maxLength={500} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
        <label className="inline-flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" checked={form.isPrimary} onChange={(e) => set('isPrimary', e.target.checked)} />
          Primary contact for this account
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={saving} className={primaryButton}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AddRelationshipModal({
  accountId,
  stakeholders,
  onClose,
  onSaved,
}: {
  accountId: number;
  stakeholders: StakeholderRecord[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [fromId, setFromId] = useState(String(stakeholders[1]?.id ?? stakeholders[0]?.id ?? ''));
  const [toId, setToId] = useState(String(stakeholders[0]?.id ?? ''));
  const [type, setType] = useState<RelationshipType>('reports_to');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fromId === toId) {
      setError('Choose two different stakeholders.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/accounts/${accountId}/relationships`, {
        method: 'POST',
        body: JSON.stringify({
          fromContactId: Number(fromId),
          toContactId: Number(toId),
          relationshipType: type,
          notes: notes.trim() || undefined,
        }),
      });
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, 'Could not save the relationship.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Add relationship" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {error && <ErrorBanner message={error} />}
        <label className="block">
          <span className={labelClass}>Stakeholder</span>
          <select className={inputClass} value={fromId} onChange={(e) => setFromId(e.target.value)}>
            {stakeholders.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelClass}>Relationship</span>
          <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as RelationshipType)}>
            {Object.entries(RELATIONSHIP_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelClass}>Other stakeholder</span>
          <select className={inputClass} value={toId} onChange={(e) => setToId(e.target.value)}>
            {stakeholders.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelClass}>Notes (optional)</span>
          <input className={inputClass} maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={saving} className={primaryButton}>
            {saving ? 'Saving…' : 'Save relationship'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
