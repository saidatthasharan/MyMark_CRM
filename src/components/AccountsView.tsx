import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Brain,
  CheckCircle2,
  Globe,
  Link2,
  MessageSquarePlus,
  Plus,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest, formatCurrency, formatDateShort } from '../lib/api.ts';
import type { AccountDetail360, AccountRecord } from '../types/crm.ts';
import { TimelinePanel } from './customer360/TimelinePanel.tsx';
import { StakeholderMap } from './customer360/StakeholderMap.tsx';
import { CommitmentLedger } from './customer360/CommitmentLedger.tsx';
import { ErrorBanner, errorMessage } from './customer360/shared.tsx';

interface AccountsViewProps {
  currency: string;
  permissions: string[];
  selectedAccountId: number | null;
  onSelectAccount: (id: number | null) => void;
}

const ROLE_LABELS: Record<string, string> = {
  decision_maker: 'Decision Maker',
  champion: 'Champion',
  approver: 'Approver',
  buyer: 'Buyer',
  influencer: 'Influencer',
  detractor: 'Detractor',
  stakeholder: 'Stakeholder',
};

const MEMORY_TYPE_LABELS: Record<string, string> = {
  verified_fact: 'Verified Fact',
  ai_inference: 'AI Inference',
  user_opinion: 'User Opinion',
  historical: 'Historical',
};

export function AccountsView({
  currency,
  permissions,
  selectedAccountId,
  onSelectAccount,
}: AccountsViewProps) {
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [detail, setDetail] = useState<AccountDetail360 | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showNewModal, setShowNewModal] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const canWriteAccounts = permissions.includes('accounts:write');
  const canManageSupplierTypes = permissions.includes('integrations:manage');
  const [updatingRelationshipId, setUpdatingRelationshipId] = useState<number | null>(null);

  const updateRelationshipType = async (
    accountId: number,
    relationshipType: 'customer' | 'supplier' | 'partner' | 'other'
  ) => {
    setUpdatingRelationshipId(accountId);
    setListError(null);
    try {
      const result = await apiRequest<{ account: AccountRecord }>(
        `/api/v1/accounts/${accountId}/relationship-type`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ relationshipType }) }
      );
      setAccounts((current) => current.map((account) =>
        account.id === accountId ? { ...account, customFields: result.account.customFields } : account
      ));
    } catch (err) {
      setListError(errorMessage(err, 'Could not update the account relationship type.'));
    } finally {
      setUpdatingRelationshipId(null);
    }
  };

  const loadAccounts = async () => {
    setLoading(true);
    setListError(null);
    try {
      const data = await apiRequest<{ accounts: AccountRecord[] }>('/api/v1/accounts');
      setAccounts(data.accounts);
    } catch (err) {
      setListError(errorMessage(err, 'Could not load accounts.'));
    } finally {
      setLoading(false);
    }
  };

  const loadAccountDetail = async (id: number, opts: { quiet?: boolean } = {}) => {
    if (!opts.quiet) setLoading(true);
    setDetailError(null);
    try {
      const data = await apiRequest<AccountDetail360>(`/api/v1/accounts/${id}`);
      setDetail(data);
    } catch (err) {
      setDetail(null);
      setDetailError(errorMessage(err, 'Could not load this customer.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedAccountId) {
      loadAccountDetail(selectedAccountId);
    } else {
      setDetail(null);
      loadAccounts();
    }
  }, [selectedAccountId]);

  if (selectedAccountId && detail && detail.account.id === selectedAccountId) {
    return (
      <Customer360Detail
        detail={detail}
        currency={currency}
        permissions={permissions}
        onBack={() => onSelectAccount(null)}
        onRefresh={() => loadAccountDetail(selectedAccountId, { quiet: true })}
      />
    );
  }

  if (selectedAccountId) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => onSelectAccount(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Accounts</span>
        </button>
        {detailError ? (
          <ErrorBanner message={detailError} onRetry={() => loadAccountDetail(selectedAccountId)} />
        ) : (
          <div className="py-16 text-center text-sm text-slate-400">Loading Customer 360…</div>
        )}
      </div>
    );
  }

  const filtered = accounts.filter((a) => {
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        a.name.toLowerCase().includes(q) ||
        (a.industry ?? '').toLowerCase().includes(q) ||
        (a.city ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Accounts
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Unified company and individual customer records with Customer 360 memory.
          </p>
        </div>
        {canWriteAccounts && (
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Account</span>
          </button>
        )}
      </div>

      {listError && <ErrorBanner message={listError} onRetry={loadAccounts} />}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by account, industry, or city..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {['all', 'active', 'prospect', 'at_risk'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap cursor-pointer ${
                statusFilter === s
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {s.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* High-Density Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-3 px-4">Account</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Territory / City</th>
              <th className="py-3 px-4">Relationship</th>
              <th className="py-3 px-4 text-right">Open Pipeline</th>
              <th className="py-3 px-4 text-right">Commitments</th>
              <th className="py-3 px-4 text-right">Health</th>
              <th className="py-3 px-4 text-right">Last Touch</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-slate-400">
                  Loading accounts...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-500">
                  No accounts match your filter. Create your first customer account to launch Customer 360.
                </td>
              </tr>
            ) : (
              filtered.map((acc) => (
                <tr
                  key={acc.id}
                  onClick={() => onSelectAccount(acc.id)}
                  className="hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <td className="py-3 px-4">
                    <p className="font-medium text-slate-900">{acc.name}</p>
                    <p className="text-xs text-slate-500">
                      {acc.industry || 'General'} · {acc.accountType === 'individual' ? 'Individual' : 'Company'}
                    </p>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`text-xs font-medium capitalize ${
                        acc.status === 'active'
                          ? 'text-emerald-700'
                          : acc.status === 'at_risk'
                            ? 'text-red-600'
                            : 'text-slate-600'
                      }`}
                    >
                      {acc.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {acc.city || '—'} {acc.territory ? `· ${acc.territory}` : ''}
                  </td>
                  <td className="py-3 px-4" onClick={(event) => event.stopPropagation()}>
                    {canManageSupplierTypes ? (
                      <select
                        aria-label={`Relationship type for ${acc.name}`}
                        value={acc.customFields?.mymark_relationship_type === 'customer' ||
                          acc.customFields?.mymark_relationship_type === 'supplier' ||
                          acc.customFields?.mymark_relationship_type === 'partner' ||
                          acc.customFields?.mymark_relationship_type === 'other'
                          ? acc.customFields.mymark_relationship_type
                          : 'other'}
                        disabled={updatingRelationshipId === acc.id}
                        onChange={(event) => updateRelationshipType(acc.id, event.target.value as 'customer' | 'supplier' | 'partner' | 'other')}
                        className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 disabled:opacity-50"
                      >
                        <option value="customer">Customer</option>
                        <option value="supplier">Supplier</option>
                        <option value="partner">Partner</option>
                        <option value="other">Other</option>
                      </select>
                    ) : (
                      <span className="text-xs capitalize text-slate-600">{acc.customFields?.mymark_relationship_type || 'Unclassified'}</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-900">
                    {formatCurrency(acc.openOpportunityValue ?? 0, currency)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                    {acc.openCommitmentsCount ?? 0}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold">
                    <span
                      className={
                        acc.healthScore >= 75
                          ? 'text-emerald-700'
                          : acc.healthScore >= 55
                            ? 'text-amber-600'
                            : 'text-red-600'
                      }
                    >
                      {acc.healthScore}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-500">
                    {formatDateShort(acc.lastInteractionAt)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showNewModal && (
        <NewAccountModal
          onClose={() => setShowNewModal(false)}
          onCreated={async (id) => {
            setShowNewModal(false);
            await loadAccounts();
            onSelectAccount(id);
          }}
        />
      )}
    </div>
  );
}

function Customer360Detail({
  detail,
  currency,
  permissions,
  onBack,
  onRefresh,
}: {
  detail: AccountDetail360;
  currency: string;
  permissions: string[];
  onBack: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { account } = detail;
  const [activeTab, setActiveTab] = useState<
    'timeline' | 'stakeholders' | 'memory' | 'deals' | 'commitments'
  >('timeline');
  const [showLogInteraction, setShowLogInteraction] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [showAddMemory, setShowAddMemory] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const can = (p: string) => permissions.includes(p);

  const refreshAll = async () => {
    await onRefresh();
    setRefreshKey((k) => k + 1);
  };

  const handleStatusChange = async (status: AccountRecord['status']) => {
    setActionError(null);
    try {
      await apiRequest(`/api/v1/accounts/${account.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refreshAll();
    } catch (err) {
      setActionError(errorMessage(err, 'Could not update the account status.'));
    }
  };

  const handleVerifyMemory = async (memoryId: number, current: boolean) => {
    setActionError(null);
    try {
      await apiRequest(`/api/v1/memories/${memoryId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          verified: !current,
          memoryType: !current ? 'verified_fact' : 'ai_inference',
        }),
      });
      await refreshAll();
    } catch (err) {
      setActionError(errorMessage(err, 'Could not update this memory.'));
    }
  };

  const proposedCount = detail.commitments.filter((c) => c.status === 'proposed').length;
  const activeCommitments = detail.commitments.filter(
    (c) => c.status === 'open' || c.status === 'at_risk' || c.status === 'overdue'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header Breadcrumb + Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Accounts</span>
          </button>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            {account.name}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
            <span>{account.industry || 'General Industry'}</span>
            <span aria-hidden="true">·</span>
            <span>{account.city || account.territory || 'India'}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <Globe className="w-3 h-3" />
              Language: {account.preferredLanguage.toUpperCase()}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-medium text-slate-800">
              Health {account.healthScore}/100
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Account status"
            value={account.status}
            disabled={!can('accounts:write')}
            onChange={(e) => handleStatusChange(e.target.value as AccountRecord['status'])}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900 disabled:opacity-60"
          >
            <option value="active">Active Customer</option>
            <option value="prospect">Prospect</option>
            <option value="at_risk">At Risk</option>
            <option value="churned">Churned</option>
          </select>
          {can('contacts:write') && (
            <button
              type="button"
              onClick={() => setShowAddContact(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Stakeholder</span>
            </button>
          )}
          {can('interactions:write') && (
            <button
              type="button"
              onClick={() => setShowLogInteraction(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Log Interaction</span>
            </button>
          )}
        </div>
      </div>

      {actionError && <ErrorBanner message={actionError} />}

      {/* Customer 360 Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto max-w-full">
        {(
          [
            ['timeline', 'Timeline'],
            ['stakeholders', `Stakeholders (${detail.contacts.length})`],
            ['memory', `Customer Memory (${detail.memories.length})`],
            ['deals', `Opportunities (${detail.opportunities.length})`],
            [
              'commitments',
              `Commitments (${activeCommitments}${proposedCount > 0 ? ` · ${proposedCount} to review` : ''})`,
            ],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={activeTab === key}
            onClick={() => setActiveTab(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === key
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main 360 Viewport + Persistent Account Intelligence Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8">
          {activeTab === 'timeline' && (
            <TimelinePanel
              accountId={account.id}
              contacts={detail.contacts}
              opportunities={detail.opportunities}
              refreshKey={refreshKey}
              canLogInteraction={can('interactions:write')}
              onLogInteraction={() => setShowLogInteraction(true)}
            />
          )}

          {activeTab === 'stakeholders' && (
            <StakeholderMap
              accountId={account.id}
              refreshKey={refreshKey}
              canEdit={can('contacts:write')}
              onAddStakeholder={() => setShowAddContact(true)}
              onChanged={() => {
                void onRefresh();
              }}
            />
          )}

          {activeTab === 'memory' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Brain className="w-4 h-4 text-indigo-600" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Customer Memory Engine
                  </h2>
                </div>
                {can('memories:write') && (
                  <button
                    type="button"
                    onClick={() => setShowAddMemory(true)}
                    className="text-xs font-medium text-slate-900 hover:underline cursor-pointer"
                  >
                    + Record memory
                  </button>
                )}
              </div>
              {detail.memories.length === 0 ? (
                <p className="py-8 text-sm text-slate-500">
                  No customer memory items stored yet. Log an interaction to auto-extract verified facts and buying signals.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {detail.memories.map((mem) => (
                    <div key={mem.id} className="py-4 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span
                            className={`font-medium ${
                              mem.memoryType === 'verified_fact'
                                ? 'text-emerald-700'
                                : mem.memoryType === 'ai_inference'
                                  ? 'text-indigo-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {MEMORY_TYPE_LABELS[mem.memoryType] || mem.memoryType}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">{mem.category.replace('_', ' ')}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{mem.confidence}% confidence</span>
                        </div>
                        <p className="text-sm text-slate-900 leading-relaxed">{mem.content}</p>
                        <p className="text-xs text-slate-500">
                          Source: {mem.sourceRef} · {formatDateShort(mem.createdAt)}
                        </p>
                      </div>
                      {can('memories:write') ? (
                        <button
                          type="button"
                          onClick={() => handleVerifyMemory(mem.id, mem.verified)}
                          title={mem.verified ? 'Click to mark as unverified' : 'Confirm this is accurate'}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 shrink-0 cursor-pointer"
                        >
                          {mem.verified ? 'Verified' : 'Verify Fact'}
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500 shrink-0">{mem.verified ? 'Verified' : 'Unverified'}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'deals' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="font-display text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">
                Commercial Opportunities
              </h2>
              {detail.opportunities.length === 0 ? (
                <p className="py-8 text-sm text-slate-500">No opportunities linked to this account.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {detail.opportunities.map((opp) => (
                    <div key={opp.id} className="py-4 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{opp.name}</p>
                        <p className="text-xs text-slate-500 mt-0.5 capitalize">
                          Stage: {opp.stage.replace('_', ' ')} · Probability {opp.probability}% · Close{' '}
                          {formatDateShort(opp.expectedCloseDate)}
                        </p>
                        {opp.nextBestAction && (
                          <p className="text-xs text-slate-700 mt-1">
                            Next step: {opp.nextBestAction}
                          </p>
                        )}
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {formatCurrency(opp.amount, opp.currency || currency)}
                        </p>
                        <p
                          className={`text-xs capitalize ${
                            opp.riskLevel === 'high'
                              ? 'text-red-600'
                              : opp.riskLevel === 'medium'
                                ? 'text-amber-600'
                                : 'text-emerald-700'
                          }`}
                        >
                          {opp.riskLevel} risk
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'commitments' && (
            <CommitmentLedger
              accountId={account.id}
              commitments={detail.commitments}
              tasks={detail.tasks}
              contacts={detail.contacts}
              opportunities={detail.opportunities}
              interactions={detail.interactions}
              canEdit={can('commitments:write')}
              onChanged={refreshAll}
            />
          )}
        </div>

        {/* Account Dossier Right Rail */}
        <aside className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-xs font-semibold text-slate-900">
              Account Profile
            </h3>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Email</dt>
                <dd className="text-slate-900 truncate">{account.email || '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Phone</dt>
                <dd className="text-slate-900 font-mono tabular-nums">{account.phone || '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Annual Revenue</dt>
                <dd className="text-slate-900 font-mono tabular-nums">
                  {account.annualRevenue ? formatCurrency(account.annualRevenue, currency) : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Employees</dt>
                <dd className="text-slate-900 font-mono tabular-nums">
                  {account.employeeCount ?? '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Products</dt>
                <dd className="text-slate-900 text-right">
                  {account.productsUsed?.length ? account.productsUsed.join(', ') : 'None yet'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Link2 className="w-3.5 h-3.5 text-slate-500" />
              <h3 className="font-display text-xs font-semibold text-slate-900">
                Connected System References
              </h3>
            </div>
            {detail.externalMappings.length > 0 ? (
              <div className="space-y-2.5">
                {detail.externalMappings.map((m) => (
                  <div key={m.id} className="text-xs border-t border-slate-100 pt-2.5 first:border-0 first:pt-0">
                    <p className="font-medium text-slate-900">{m.displayName}</p>
                    <p className="text-slate-500 font-mono mt-0.5">
                      {m.externalEntity}: {m.externalId}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 leading-relaxed">
                Operating in standalone mode. Connect MyMark ERP Ops, ProcureIQ, or Urbana in Integrations to link external operational references without duplicating databases.
              </p>
            )}
          </div>
        </aside>
      </div>

      {showLogInteraction && (
        <LogInteractionModal
          accountId={account.id}
          accountName={account.name}
          onClose={() => setShowLogInteraction(false)}
          onSaved={async () => {
            setShowLogInteraction(false);
            await refreshAll();
          }}
        />
      )}

      {showAddContact && (
        <AddContactModal
          accountId={account.id}
          onClose={() => setShowAddContact(false)}
          onSaved={async () => {
            setShowAddContact(false);
            await refreshAll();
          }}
        />
      )}

      {showAddMemory && (
        <AddMemoryModal
          accountId={account.id}
          onClose={() => setShowAddMemory(false)}
          onSaved={async () => {
            setShowAddMemory(false);
            await refreshAll();
          }}
        />
      )}
    </div>
  );
}

function NewAccountModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState<'company' | 'individual'>('company');
  const [industry, setIndustry] = useState('');
  const [city, setCity] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ account: AccountRecord }>('/api/v1/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name,
          accountType,
          industry,
          city,
          email,
          phone,
          preferredLanguage,
          status: 'active',
        }),
      });
      onCreated(res.account.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">Create Account</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Account name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Godavari Textiles Pvt Ltd"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as 'company' | 'individual')}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="company">Company</option>
                <option value="individual">Individual</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
              <input
                type="text"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="Manufacturing"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Bengaluru"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Language</label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="te">Telugu</option>
                <option value="ta">Tamil</option>
                <option value="kn">Kannada</option>
                <option value="ml">Malayalam</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </div>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function LogInteractionModal({
  accountId,
  accountName,
  onClose,
  onSaved,
}: {
  accountId: number;
  accountName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [channel, setChannel] = useState('meeting');
  const [subject, setSubject] = useState('');
  const [rawContent, setRawContent] = useState('');
  const [autoExtract, setAutoExtract] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/accounts/${accountId}/interactions`, {
        method: 'POST',
        body: JSON.stringify({
          channel,
          subject,
          rawContent,
          autoExtractIntelligence: autoExtract,
          consentVerified: true,
        }),
      });
      await onSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save interaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Log Customer Interaction
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {accountName} · Supports English, Hindi, Telugu, Tamil, Kannada, Malayalam & Hinglish
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="meeting">Meeting</option>
                <option value="call">Phone Call</option>
                <option value="transcript">Call Transcript</option>
                <option value="email">Email</option>
                <option value="message">WhatsApp / Message</option>
                <option value="note">Internal Note</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Q1 Pricing & Implementation Review"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Original conversation notes or transcript
            </label>
            <textarea
              rows={5}
              required
              value={rawContent}
              onChange={(e) => setRawContent(e.target.value)}
              placeholder='Paste notes in English, Hindi, Telugu, Tamil, Kannada, Malayalam, or Hinglish — e.g. "Client asked for revised GST quote. We promised to share updated pricing by Friday."'
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoExtract}
              onChange={(e) => setAutoExtract(e.target.checked)}
              className="accent-slate-900"
            />
            <span>
              Automatically extract language, sentiment, commitments, and Customer Memory facts
            </span>
          </label>

          {error && <p className="text-xs text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Analyzing & Saving...' : 'Save Interaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddContactModal({
  accountId,
  onClose,
  onSaved,
}: {
  accountId: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [relationshipRole, setRelationshipRole] = useState('decision_maker');
  const [influenceLevel, setInfluenceLevel] = useState('high');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest(`/api/v1/accounts/${accountId}/contacts`, {
        method: 'POST',
        body: JSON.stringify({
          firstName,
          lastName,
          jobTitle,
          email,
          phone,
          relationshipRole,
          influenceLevel,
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
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">Add Stakeholder</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="First name"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Last name"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <input
            type="text"
            placeholder="Job title (e.g., Chief Procurement Officer)"
            value={jobTitle}
            onChange={(e) => setJobTitle(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              placeholder="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={relationshipRole}
              onChange={(e) => setRelationshipRole(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="decision_maker">Decision Maker</option>
              <option value="champion">Champion</option>
              <option value="approver">Approver</option>
              <option value="buyer">Buyer</option>
              <option value="influencer">Influencer</option>
              <option value="detractor">Detractor</option>
            </select>
            <select
              value={influenceLevel}
              onChange={(e) => setInfluenceLevel(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="high">High Influence</option>
              <option value="medium">Medium Influence</option>
              <option value="low">Low Influence</option>
            </select>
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
              {saving ? 'Saving...' : 'Save Stakeholder'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AddMemoryModal({
  accountId,
  onClose,
  onSaved,
}: {
  accountId: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [memoryType, setMemoryType] = useState<'verified_fact' | 'user_opinion' | 'historical'>(
    'verified_fact'
  );
  const [category, setCategory] = useState('requirement');
  const [content, setContent] = useState('');
  const [sourceRef, setSourceRef] = useState('Account Executive Entry');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest(`/api/v1/accounts/${accountId}/memories`, {
        method: 'POST',
        body: JSON.stringify({ memoryType, category, content, sourceRef, confidence: 95 }),
      });
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Record Customer Memory
          </h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <select
              value={memoryType}
              onChange={(e) =>
                setMemoryType(e.target.value as 'verified_fact' | 'user_opinion' | 'historical')
              }
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="verified_fact">Verified Fact</option>
              <option value="user_opinion">User Opinion</option>
              <option value="historical">Historical Context</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="requirement">Requirement</option>
              <option value="preference">Preference</option>
              <option value="objection">Objection</option>
              <option value="agreement">Agreement</option>
              <option value="buying_signal">Buying Signal</option>
              <option value="risk">Relationship Risk</option>
            </select>
          </div>
          <textarea
            rows={3}
            required
            placeholder="Record factual customer knowledge..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <input
            type="text"
            required
            placeholder="Provenance / source reference"
            value={sourceRef}
            onChange={(e) => setSourceRef(e.target.value)}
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
              {saving ? 'Saving...' : 'Save Memory'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
