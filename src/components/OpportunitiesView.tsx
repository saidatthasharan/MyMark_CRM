import React, { useEffect, useState } from 'react';
import { Columns3, Plus, Table2, X } from 'lucide-react';
import { apiRequest, formatCurrency, formatDateShort } from '../lib/api.ts';
import type { AccountRecord, OpportunityRecord } from '../types/crm.ts';

interface OpportunitiesViewProps {
  currency: string;
  onOpenAccount: (accountId: number) => void;
}

const STAGES: Array<{ key: OpportunityRecord['stage']; label: string }> = [
  { key: 'discovery', label: 'Discovery' },
  { key: 'qualification', label: 'Qualification' },
  { key: 'proposal', label: 'Proposal' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'closed_won', label: 'Closed Won' },
  { key: 'closed_lost', label: 'Closed Lost' },
];

export function OpportunitiesView({ currency, onOpenAccount }: OpportunitiesViewProps) {
  const [opportunities, setOpportunities] = useState<OpportunityRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [loading, setLoading] = useState(true);
  const [showNewModal, setShowNewModal] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [oppData, accData] = await Promise.all([
        apiRequest<{ opportunities: OpportunityRecord[] }>('/api/v1/opportunities'),
        apiRequest<{ accounts: AccountRecord[] }>('/api/v1/accounts'),
      ]);
      setOpportunities(oppData.opportunities);
      setAccounts(accData.accounts);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleStageChange = async (id: number, stage: OpportunityRecord['stage']) => {
    await apiRequest(`/api/v1/opportunities/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ stage }),
    });
    await loadData();
  };

  const openOpps = opportunities.filter((o) => o.status === 'open');
  const totalOpen = openOpps.reduce((s, o) => s + Number(o.amount || 0), 0);
  const weightedForecast = openOpps.reduce(
    (s, o) => s + Number(o.amount || 0) * ((o.probability || 0) / 100),
    0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Opportunities
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1 font-mono tabular-nums">
            <span>Open Pipeline: {formatCurrency(totalOpen, currency)}</span>
            <span aria-hidden="true">·</span>
            <span>Weighted Forecast: {formatCurrency(weightedForecast, currency)}</span>
            <span aria-hidden="true">·</span>
            <span>{openOpps.length} active deals</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                viewMode === 'kanban'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Opportunity</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-400">Loading pipeline...</div>
      ) : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-start">
          {STAGES.filter((s) => s.key !== 'closed_lost').map((stage) => {
            const laneOpps = opportunities.filter((o) => o.stage === stage.key);
            const laneTotal = laneOpps.reduce((s, o) => s + Number(o.amount || 0), 0);
            return (
              <div
                key={stage.key}
                className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-3 min-h-[260px]"
              >
                <div className="flex items-center justify-between px-1">
                  <div>
                    <h2 className="font-display text-xs font-semibold text-slate-900">
                      {stage.label}
                    </h2>
                    <p className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                      {formatCurrency(laneTotal, currency)} · {laneOpps.length}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {laneOpps.length === 0 ? (
                    <p className="text-xs text-slate-400 px-1 py-4">No deals in {stage.label}</p>
                  ) : (
                    laneOpps.map((opp) => (
                      <div
                        key={opp.id}
                        className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2 hover:border-slate-300 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenAccount(opp.accountId)}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer block truncate"
                        >
                          {opp.accountName}
                        </button>
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {opp.name}
                        </p>
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                          <span className="font-semibold text-slate-900">
                            {formatCurrency(opp.amount, opp.currency || currency)}
                          </span>
                          <span className="text-slate-500">{opp.probability}%</span>
                        </div>

                        <div className="text-[11px] text-slate-500 flex items-center justify-between">
                          <span>Close {formatDateShort(opp.expectedCloseDate)}</span>
                          <span
                            className={`font-medium capitalize ${
                              opp.riskLevel === 'high'
                                ? 'text-red-600'
                                : opp.riskLevel === 'medium'
                                  ? 'text-amber-600'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {opp.riskLevel} risk
                          </span>
                        </div>

                        {opp.nextBestAction && (
                          <p className="text-[11px] text-slate-600 pt-2 border-t border-slate-100 leading-relaxed">
                            Next: {opp.nextBestAction}
                          </p>
                        )}

                        <div className="pt-1">
                          <select
                            aria-label={`Move stage for ${opp.name}`}
                            value={opp.stage}
                            onChange={(e) =>
                              handleStageChange(opp.id, e.target.value as OpportunityRecord['stage'])
                            }
                            className="w-full text-[11px] border border-slate-200 rounded-md px-2 py-1 bg-slate-50 text-slate-700 focus:outline-none focus:border-slate-900"
                          >
                            {STAGES.map((st) => (
                              <option key={st.key} value={st.key}>
                                Stage: {st.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Opportunity</th>
                <th className="py-3 px-4">Stage</th>
                <th className="py-3 px-4 text-right">Value</th>
                <th className="py-3 px-4 text-right">Prob.</th>
                <th className="py-3 px-4">Risk Assessment</th>
                <th className="py-3 px-4 text-right">Expected Close</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {opportunities.map((opp) => (
                <tr key={opp.id} className="hover:bg-slate-50">
                  <td className="py-3.5 px-4">
                    <p className="font-medium text-slate-900">{opp.name}</p>
                    <button
                      type="button"
                      onClick={() => onOpenAccount(opp.accountId)}
                      className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      {opp.accountName}
                    </button>
                  </td>
                  <td className="py-3.5 px-4">
                    <select
                      value={opp.stage}
                      onChange={(e) =>
                        handleStageChange(opp.id, e.target.value as OpportunityRecord['stage'])
                      }
                      className="text-xs border border-slate-200 rounded-md px-2 py-1 bg-white"
                    >
                      {STAGES.map((st) => (
                        <option key={st.key} value={st.key}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                    {formatCurrency(opp.amount, opp.currency || currency)}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                    {opp.probability}%
                  </td>
                  <td className="py-3.5 px-4 text-xs max-w-xs">
                    <span
                      className={`font-medium capitalize ${
                        opp.riskLevel === 'high'
                          ? 'text-red-600'
                          : opp.riskLevel === 'medium'
                            ? 'text-amber-600'
                            : 'text-emerald-700'
                      }`}
                    >
                      {opp.riskLevel} risk
                    </span>
                    {opp.riskReason && <p className="text-slate-500 truncate">{opp.riskReason}</p>}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-slate-500">
                    {formatDateShort(opp.expectedCloseDate)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showNewModal && (
        <NewOpportunityModal
          accounts={accounts}
          onClose={() => setShowNewModal(false)}
          onCreated={async () => {
            setShowNewModal(false);
            await loadData();
          }}
        />
      )}
    </div>
  );
}

function NewOpportunityModal({
  accounts,
  onClose,
  onCreated,
}: {
  accounts: AccountRecord[];
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ? String(accounts[0].id) : '');
  const [name, setName] = useState('');
  const [stage, setStage] = useState<OpportunityRecord['stage']>('discovery');
  const [amount, setAmount] = useState('750000');
  const [expectedCloseDate, setExpectedCloseDate] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  );
  const [nextBestAction, setNextBestAction] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) return;
    setSaving(true);
    try {
      await apiRequest('/api/v1/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          accountId: Number(accountId),
          name,
          stage,
          amount,
          expectedCloseDate,
          nextBestAction,
        }),
      });
      await onCreated();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Create Opportunity
          </h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Account</label>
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
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Opportunity title
            </label>
            <input
              type="text"
              required
              placeholder="e.g., Pan-India Annual Enterprise License"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Stage</label>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value as OpportunityRecord['stage'])}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {STAGES.map((st) => (
                  <option key={st.key} value={st.key}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
              <input
                type="number"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Close date</label>
              <input
                type="date"
                value={expectedCloseDate}
                onChange={(e) => setExpectedCloseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Next best action
            </label>
            <input
              type="text"
              placeholder="e.g., Align commercial schedule with Finance lead"
              value={nextBestAction}
              onChange={(e) => setNextBestAction(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !accountId}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              {saving ? 'Creating...' : 'Create Deal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
