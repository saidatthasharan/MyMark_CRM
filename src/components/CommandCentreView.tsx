import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { apiRequest, formatCurrency, formatDateShort } from '../lib/api.ts';
import type { AiBriefingResult, CommitmentRecord, DashboardSummary } from '../types/crm.ts';
import { CommitmentActionModal } from './customer360/CommitmentLedger.tsx';

interface CommandCentreProps {
  currency: string;
  userName: string;
  onOpenAccount: (accountId: number) => void;
  onNavigate: (tab: string) => void;
  onOpenCopilot: (presetPrompt?: string) => void;
}

const STAGE_LABELS: Record<string, string> = {
  discovery: 'Discovery',
  qualification: 'Qualification',
  proposal: 'Proposal',
  negotiation: 'Negotiation',
  closed_won: 'Closed Won',
};

export function CommandCentreView({
  currency,
  userName,
  onOpenAccount,
  onNavigate,
  onOpenCopilot,
}: CommandCentreProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [briefing, setBriefing] = useState<AiBriefingResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingBriefing, setLoadingBriefing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<DashboardSummary>('/api/v1/dashboard');
      setSummary(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  const loadBriefing = async () => {
    setLoadingBriefing(true);
    try {
      const data = await apiRequest<AiBriefingResult>('/api/v1/ai/briefing');
      setBriefing(data);
    } catch (err) {
      console.error('Briefing error:', err);
    } finally {
      setLoadingBriefing(false);
    }
  };

  useEffect(() => {
    loadDashboard();
    loadBriefing();
  }, []);

  // Completion notes are required (commitment ledger rule), so completion opens a dialog.
  const [completing, setCompleting] = useState<CommitmentRecord | null>(null);


  const handleCompleteTask = async (id: number) => {
    try {
      await apiRequest(`/api/v1/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'done' }),
      });
      await loadDashboard();
    } catch (err) {
      console.error('Complete task error:', err);
    }
  };

  if (loading && !summary) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-24 bg-white border border-slate-200 rounded-lg" />
          ))}
        </div>
        <div className="h-56 bg-white border border-slate-200 rounded-lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 bg-white border border-red-200 rounded-lg text-sm text-red-700">
        {error}
      </div>
    );
  }

  const m = summary?.metrics;

  return (
    <div className="space-y-8">
      {/* Greeting & Executive Action Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Command Centre
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Good day, {userName.split(' ')[0]}. Here is your relationship pulse and execution queue.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onOpenCopilot('Prepare a briefing for my next customer meeting.')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Prepare Meeting Brief
          </button>
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open Customer 360
          </button>
        </div>
      </div>

      {/* Primary KPI Grid — Tabular Numerals */}
      {m && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <KpiTile
            label="Active Pipeline"
            value={formatCurrency(m.pipelineValue, currency)}
            sub={`${m.activeOpportunities} open deals`}
            onClick={() => onNavigate('opportunities')}
          />
          <KpiTile
            label="Accounts"
            value={String(m.totalAccounts)}
            sub={`${m.activeCustomers} active · ${m.atRiskAccounts} at risk`}
            tone={m.atRiskAccounts > 0 ? 'amber' : 'neutral'}
            onClick={() => onNavigate('accounts')}
          />
          <KpiTile
            label="Qualified Leads"
            value={String(m.qualifiedLeads)}
            sub={`${m.newLeads} new inbound`}
            onClick={() => onNavigate('leads')}
          />
          <KpiTile
            label="Open Commitments"
            value={String(m.openCommitments)}
            sub={
              m.overdueCommitments > 0
                ? `${m.overdueCommitments} overdue`
                : `${m.commitmentCompletionRate}% fulfilled`
            }
            tone={m.overdueCommitments > 0 ? 'crimson' : 'green'}
            onClick={() => onNavigate('execution')}
          />
          <KpiTile
            label="Follow-ups Due"
            value={String(m.followUpsDue)}
            sub={m.overdueTasks > 0 ? `${m.overdueTasks} overdue tasks` : 'On schedule'}
            tone={m.overdueTasks > 0 ? 'amber' : 'neutral'}
            onClick={() => onNavigate('execution')}
          />
          <KpiTile
            label="Avg Account Health"
            value={`${m.avgHealthScore}/100`}
            sub={m.wonRevenue > 0 ? `${formatCurrency(m.wonRevenue, currency)} won` : 'Verified records'}
            tone={m.avgHealthScore >= 75 ? 'green' : 'amber'}
            onClick={() => onNavigate('accounts')}
          />
        </div>
      )}

      {/* AI Executive Briefing — Focal Anchor */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                {briefing?.headline || 'Your business relationship priorities today'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Evidence-backed priorities synthesized strictly from your authorised workspace records
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadBriefing}
            disabled={loadingBriefing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingBriefing ? 'animate-spin' : ''}`} />
            <span>{loadingBriefing ? 'Analyzing...' : 'Refresh Briefing'}</span>
          </button>
        </div>

        {loadingBriefing && !briefing ? (
          <div className="py-8 text-center text-sm text-slate-500">
            Synthesizing account commitments, deal risks, and recent interactions...
          </div>
        ) : (
          <div className="divide-y divide-slate-100 mt-1">
            {(briefing?.priorities ?? []).map((item, idx) => (
              <div
                key={idx}
                className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1 max-w-3xl">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span
                      className={`font-medium capitalize ${
                        item.urgency === 'high'
                          ? 'text-red-600'
                          : item.urgency === 'medium'
                            ? 'text-amber-600'
                            : 'text-slate-600'
                      }`}
                    >
                      {item.urgency} priority
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{item.category.replace('_', ' ')}</span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    <span className="font-medium text-slate-700">Evidence:</span> {item.evidence}
                  </p>
                  <p className="text-xs text-slate-700">
                    <span className="font-medium text-slate-900">Next step:</span>{' '}
                    {item.recommendedAction}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {item.accountId ? (
                    <button
                      type="button"
                      onClick={() => onOpenAccount(item.accountId!)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>View Account</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Two-Column Execution & Pipeline Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Urgent Commitments + Tasks */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Customer Commitments Requiring Action
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('execution')}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                View all
              </button>
            </div>

            {summary && summary.urgentCommitments.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {summary.urgentCommitments.map((c) => (
                  <div key={c.id} className="py-3.5 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenAccount(c.accountId)}
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        {c.accountName}
                      </button>
                      <p className="text-sm font-medium text-slate-900 mt-0.5">{c.title}</p>
                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 font-mono tabular-nums">
                        <span className={c.status === 'overdue' ? 'text-red-600 font-medium' : ''}>
                          Due {formatDateShort(c.dueDate)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans capitalize">{c.status.replace('_', ' ')}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCompleting(c)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors shrink-0 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Mark Done</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-sm text-slate-500">
                All customer commitments are fulfilled. Promises extracted from calls and meetings will appear here.
              </p>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Upcoming Follow-Up Tasks
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('execution')}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Manage tasks
              </button>
            </div>
            {summary && summary.upcomingTasks.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {summary.upcomingTasks.map((t) => (
                  <div key={t.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{t.title}</p>
                      <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                        {t.accountName && <span>{t.accountName}</span>}
                        {t.accountName && <span aria-hidden="true">·</span>}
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
                    <button
                      type="button"
                      onClick={() => handleCompleteTask(t.id)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:bg-slate-50 shrink-0 cursor-pointer"
                    >
                      Complete
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-sm text-slate-500">No open follow-up tasks.</p>
            )}
          </div>
        </div>

        {/* Right: Pipeline Stage Summary + At-Risk Accounts */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Pipeline Distribution
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('opportunities')}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Open board
              </button>
            </div>
            <div className="mt-3 space-y-3">
              {(summary?.pipelineByStage ?? []).map((stage) => {
                const maxVal = Math.max(
                  1,
                  ...(summary?.pipelineByStage ?? []).map((s) => s.value)
                );
                const pct = Math.round((stage.value / maxVal) * 100);
                return (
                  <div key={stage.stage} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">
                        {STAGE_LABELS[stage.stage] || stage.stage}{' '}
                        <span className="text-slate-400 font-mono tabular-nums">
                          ({stage.count})
                        </span>
                      </span>
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {formatCurrency(stage.value, currency)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-900 rounded-full transition-all"
                        style={{ width: `${Math.max(pct, stage.count > 0 ? 6 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Accounts Needing Attention
              </h3>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            {summary && summary.atRiskAccountsList.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {summary.atRiskAccountsList.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => onOpenAccount(acc.id)}
                    className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50 -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">{acc.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {acc.city || acc.territory || 'India'} · Status: {acc.status.replace('_', ' ')}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className="text-sm font-semibold text-red-600">{acc.healthScore}/100</p>
                      <p className="text-[11px] text-slate-400">Health</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="py-5 text-sm text-slate-500">
                No accounts currently flagged at risk.
              </p>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Recent Customer Interactions
              </h3>
              <Clock className="w-4 h-4 text-slate-400" />
            </div>
            <div className="divide-y divide-slate-100">
              {(summary?.recentInteractions ?? []).slice(0, 4).map((int) => (
                <button
                  key={int.id}
                  type="button"
                  onClick={() => onOpenAccount(int.accountId)}
                  className="w-full py-3 text-left hover:bg-slate-50 -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-medium text-slate-700 truncate">{int.accountName}</span>
                    <span className="font-mono shrink-0">{int.originalLanguage.toUpperCase()}</span>
                  </div>
                  <p className="text-xs font-medium text-slate-900 mt-0.5 truncate">{int.subject}</p>
                  <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                    {int.extractedSummary || int.rawContent}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {completing && (
        <CommitmentActionModal
          mode="complete"
          commitment={completing}
          onClose={() => setCompleting(null)}
          onDone={async () => {
            setCompleting(null);
            await loadDashboard();
          }}
        />
      )}
    </div>
  );
}

function KpiTile({
  label,
  value,
  sub,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'neutral' | 'green' | 'amber' | 'crimson';
  onClick: () => void;
}) {
  const subColor =
    tone === 'crimson'
      ? 'text-red-600'
      : tone === 'amber'
        ? 'text-amber-600'
        : tone === 'green'
          ? 'text-emerald-600'
          : 'text-slate-500';

  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-white border border-slate-200 rounded-xl p-4 text-left hover:border-slate-300 transition-colors cursor-pointer"
    >
      <p className="text-xs text-slate-500 truncate">{label}</p>
      <p className="font-mono tabular-nums text-xl font-semibold text-slate-900 mt-1.5 truncate">
        {value}
      </p>
      <p className={`text-xs mt-1 truncate ${subColor}`}>{sub}</p>
    </button>
  );
}
