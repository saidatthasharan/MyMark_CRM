import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, X } from 'lucide-react';
import { apiRequest, formatDateShort } from '../lib/api.ts';
import type { AccountRecord, CommitmentRecord, TaskRecord } from '../types/crm.ts';

interface ExecutionViewProps {
  onOpenAccount: (accountId: number) => void;
}

export function ExecutionView({ onOpenAccount }: ExecutionViewProps) {
  const [commitments, setCommitments] = useState<CommitmentRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [section, setSection] = useState<'commitments' | 'tasks'>('commitments');
  const [loading, setLoading] = useState(true);
  const [showNewCommitment, setShowNewCommitment] = useState(false);
  const [showNewTask, setShowNewTask] = useState(false);
  const [fulfillingCommitment, setFulfillingCommitment] = useState<CommitmentRecord | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cData, tData, aData] = await Promise.all([
        apiRequest<{ commitments: CommitmentRecord[] }>('/api/v1/commitments'),
        apiRequest<{ tasks: TaskRecord[] }>('/api/v1/tasks'),
        apiRequest<{ accounts: AccountRecord[] }>('/api/v1/accounts'),
      ]);
      setCommitments(cData.commitments);
      setTasks(tData.tasks);
      setAccounts(aData.accounts);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleToggleTask = async (task: TaskRecord) => {
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    await apiRequest(`/api/v1/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Commitments & Tasks
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Track every promise made to customers alongside your operational follow-up queue.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowNewTask(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Task</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewCommitment(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Log Commitment</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setSection('commitments')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            section === 'commitments'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Commitment Intelligence ({commitments.filter((c) => c.status !== 'completed').length} open)
        </button>
        <button
          type="button"
          onClick={() => setSection('tasks')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            section === 'tasks'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Tasks ({tasks.filter((t) => t.status !== 'done').length} active)
        </button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-400">Loading execution queue...</div>
      ) : section === 'commitments' ? (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {commitments.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">
              No commitments tracked yet. Promises logged manually or extracted from interactions appear here.
            </p>
          ) : (
            commitments.map((c) => (
              <div key={c.id} className="p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-1.5 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <button
                      type="button"
                      onClick={() => onOpenAccount(c.accountId)}
                      className="font-semibold text-slate-800 hover:underline cursor-pointer"
                    >
                      {c.accountName}
                    </button>
                    <span aria-hidden="true">·</span>
                    <span>Promised by {c.promisedBy}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-mono tabular-nums ${
                        c.status === 'overdue'
                          ? 'text-red-600 font-semibold'
                          : c.status === 'completed'
                            ? 'text-emerald-700'
                            : 'text-slate-700'
                      }`}
                    >
                      Due {formatDateShort(c.dueDate)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`capitalize font-medium ${
                        c.status === 'overdue'
                          ? 'text-red-600'
                          : c.status === 'completed'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {c.status === 'proposed' ? 'Needs review (AI-detected)' : c.status.replace('_', ' ')}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-slate-900">{c.title}</p>
                  {c.sourceQuote && (
                    <p className="text-xs text-slate-500 italic">Source quote: “{c.sourceQuote}”</p>
                  )}
                  {c.completionEvidence && (
                    <p className="text-xs text-emerald-700">
                      Completion evidence: {c.completionEvidence}
                    </p>
                  )}
                </div>

                {c.status === 'proposed' ? (
                  <button
                    type="button"
                    onClick={() => onOpenAccount(c.accountId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-50 shrink-0 cursor-pointer"
                  >
                    <span>Review in Customer 360</span>
                  </button>
                ) : c.status === 'cancelled' ? (
                  <span className="text-xs font-mono text-slate-500 shrink-0">Cancelled</span>
                ) : c.status !== 'completed' ? (
                  <button
                    type="button"
                    onClick={() => setFulfillingCommitment(c)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-200 rounded-lg hover:bg-slate-50 shrink-0 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Fulfill with Evidence</span>
                  </button>
                ) : (
                  <span className="text-xs font-mono text-emerald-700 shrink-0">Fulfilled</span>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {tasks.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">No tasks created yet.</p>
          ) : (
            tasks.map((t) => (
              <div key={t.id} className="p-4 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={t.status === 'done'}
                    onChange={() => handleToggleTask(t)}
                    className="mt-1 accent-slate-900 cursor-pointer"
                  />
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium ${
                        t.status === 'done' ? 'line-through text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {t.title}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                      {t.accountName && t.accountId && (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenAccount(t.accountId!)}
                            className="hover:text-slate-900 cursor-pointer"
                          >
                            {t.accountName}
                          </button>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="font-mono tabular-nums">{formatDateShort(t.dueDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`capitalize ${
                          t.priority === 'urgent'
                            ? 'text-red-600 font-medium'
                            : t.priority === 'high'
                              ? 'text-amber-600 font-medium'
                              : ''
                        }`}
                      >
                        {t.priority}
                      </span>
                    </div>
                  </div>
                </div>
                <span className="text-xs text-slate-400 capitalize shrink-0">
                  {t.status.replace('_', ' ')}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {showNewCommitment && (
        <NewCommitmentModal
          accounts={accounts}
          onClose={() => setShowNewCommitment(false)}
          onSaved={async () => {
            setShowNewCommitment(false);
            await loadAll();
          }}
        />
      )}

      {showNewTask && (
        <NewTaskModal
          accounts={accounts}
          onClose={() => setShowNewTask(false)}
          onSaved={async () => {
            setShowNewTask(false);
            await loadAll();
          }}
        />
      )}

      {fulfillingCommitment && (
        <FulfillCommitmentModal
          commitment={fulfillingCommitment}
          onClose={() => setFulfillingCommitment(null)}
          onFulfilled={async () => {
            setFulfillingCommitment(null);
            await loadAll();
          }}
        />
      )}
    </div>
  );
}

function FulfillCommitmentModal({
  commitment,
  onClose,
  onFulfilled,
}: {
  commitment: CommitmentRecord;
  onClose: () => void;
  onFulfilled: () => Promise<void>;
}) {
  const [evidence, setEvidence] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evidence.trim()) {
      setError('Completion notes are required — describe what was delivered.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/commitments/${commitment.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'completed',
          completionEvidence: evidence.trim(),
        }),
      });
      await onFulfilled();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete the commitment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Verify Commitment Fulfillment
          </h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <p className="text-xs text-slate-600">{commitment.title}</p>
          {error && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
              {error}
            </p>
          )}
          <textarea
            rows={3}
            required
            placeholder="Record completion evidence (e.g., Emailed signed GST schedule on 10 Dec, acknowledged by VP Ops)..."
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              {saving ? 'Recording...' : 'Confirm Fulfilled'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function NewCommitmentModal({
  accounts,
  onClose,
  onSaved,
}: {
  accounts: AccountRecord[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ? String(accounts[0].id) : '');
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
  );
  const [sourceQuote, setSourceQuote] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) return;
    setSaving(true);
    try {
      await apiRequest('/api/v1/commitments', {
        method: 'POST',
        body: JSON.stringify({
          accountId: Number(accountId),
          title,
          dueDate,
          sourceQuote,
        }),
      });
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">Log Commitment</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <select
            required
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            placeholder="What was promised to the customer?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <input
            type="date"
            required
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
          />
          <textarea
            rows={2}
            placeholder="Optional source quote from meeting or call..."
            value={sourceQuote}
            onChange={(e) => setSourceQuote(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !accountId}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Commitment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function NewTaskModal({
  accounts,
  onClose,
  onSaved,
}: {
  accounts: AccountRecord[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [accountId, setAccountId] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/v1/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title,
          accountId: accountId ? Number(accountId) : null,
          priority,
          dueDate,
        }),
      });
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">Create Task</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <input
            type="text"
            required
            placeholder="Task title..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
          >
            <option value="">No linked account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High Priority</option>
              <option value="urgent">Urgent</option>
            </select>
            <input
              type="date"
              required
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
