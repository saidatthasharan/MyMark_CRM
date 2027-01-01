import React, { useEffect, useState } from 'react';
import { Shield, SlidersHorizontal, Webhook, Workflow } from 'lucide-react';
import { apiRequest, formatDateShort } from '../lib/api.ts';
import { MembersPanel } from './workspace/MembersPanel.tsx';
import type {
  AuditLogRecord,
  CommercialMode,
  IntegrationRecord,
  UxMode,
  WorkflowRecord,
  WorkspaceBootstrap,
} from '../types/crm.ts';

interface WorkspaceAdminViewProps {
  mode: 'workflows' | 'integrations' | 'governance';
  bootstrap: WorkspaceBootstrap;
  onRefreshBootstrap: () => Promise<void>;
}

interface GovernancePayload {
  roles: Array<{ id: number; name: string; slug: string; permissions: string[] }>;
  teams: Array<{ id: number; name: string; territory: string | null }>;
  organisations: Array<{
    id: number;
    name: string;
    businessUnit: string;
    territory: string;
    industry: string | null;
  }>;
  entitlements: WorkspaceBootstrap['entitlements'];
  auditLogs: AuditLogRecord[];
}

export function WorkspaceAdminView({
  mode,
  bootstrap,
  onRefreshBootstrap,
}: WorkspaceAdminViewProps) {
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationRecord[]>([]);
  const [governance, setGovernance] = useState<GovernancePayload | null>(null);
  const [endpointDrafts, setEndpointDrafts] = useState<Record<number, string>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [updatingWorkspace, setUpdatingWorkspace] = useState(false);

  const loadSection = async () => {
    if (mode === 'workflows') {
      const data = await apiRequest<{ workflows: WorkflowRecord[] }>('/api/v1/workflows');
      setWorkflows(data.workflows);
    } else if (mode === 'integrations') {
      const data = await apiRequest<{ integrations: IntegrationRecord[] }>('/api/v1/integrations');
      setIntegrations(data.integrations);
      const drafts: Record<number, string> = {};
      data.integrations.forEach((i) => {
        drafts[i.id] = i.endpointUrl ?? '';
      });
      setEndpointDrafts(drafts);
    } else {
      const data = await apiRequest<GovernancePayload>('/api/v1/governance');
      setGovernance(data);
    }
  };

  useEffect(() => {
    loadSection();
  }, [mode]);

  const handleToggleWorkflow = async (wf: WorkflowRecord) => {
    await apiRequest(`/api/v1/workflows/${wf.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !wf.isActive }),
    });
    await loadSection();
  };

  const handleSaveIntegration = async (item: IntegrationRecord, nextStatus: IntegrationRecord['status']) => {
    setSavingId(item.id);
    try {
      await apiRequest(`/api/v1/integrations/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          endpointUrl: endpointDrafts[item.id]?.trim() || null,
        }),
      });
      await loadSection();
    } finally {
      setSavingId(null);
    }
  };

  const handleWorkspaceChange = async (patch: {
    uxMode?: UxMode;
    commercialMode?: CommercialMode;
  }) => {
    setUpdatingWorkspace(true);
    try {
      await apiRequest('/api/v1/workspace', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await onRefreshBootstrap();
      if (mode === 'governance') {
        await loadSection();
      }
    } finally {
      setUpdatingWorkspace(false);
    }
  };

  if (mode === 'workflows') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Workflow Automation
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Event-driven execution rules with human approval gates on consequential actions.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {workflows.map((wf) => (
            <div key={wf.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Workflow className="w-4 h-4 text-slate-500" />
                  <h2 className="text-sm font-semibold text-slate-900">{wf.name}</h2>
                </div>
                <p className="text-xs text-slate-600">{wf.description}</p>
                <p className="text-xs text-slate-500 font-mono">
                  Trigger: {wf.triggerEvent} · Action: {wf.actionType}
                  {wf.requiresApproval ? ' · Approval required' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleWorkflow(wf)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors shrink-0 cursor-pointer ${
                  wf.isActive
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {wf.isActive ? 'Active' : 'Paused'}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'integrations') {
    const isEcosystem = bootstrap.tenant?.commercialMode === 'ecosystem';
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Integration Registry & Ecosystem Contracts
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Explicit v1 event contracts with clear single-product record ownership. CRM works independently without any external product.
            </p>
          </div>
          <span className="text-xs font-medium text-slate-600 capitalize">
            Commercial Mode: {bootstrap.tenant?.commercialMode}
          </span>
        </div>

        {!isEcosystem && (
          <div className="p-4 bg-white border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              Your workspace is configured for <strong>Standalone CRM</strong>. Enable{' '}
              <strong>MyMark Ecosystem</strong> mode in Governance & Settings to unlock suite connectors for ERP Ops, ProcureIQ, RevOps IQ, Sales Agent IQ, and Urbana.
            </p>
            <button
              type="button"
              disabled={updatingWorkspace}
              onClick={() => handleWorkspaceChange({ commercialMode: 'ecosystem' })}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Enable Ecosystem Mode
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {integrations.map((item) => {
            const locked = item.category === 'mymark_ecosystem' && !isEcosystem;
            return (
              <div
                key={item.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Webhook className="w-4 h-4 text-slate-500" />
                      <h2 className="font-display text-sm font-semibold text-slate-900">
                        {item.displayName}
                      </h2>
                    </div>
                    <span
                      className={`text-xs font-medium capitalize ${
                        item.status === 'configured' || item.status === 'connected'
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {locked ? 'Entitlement Off' : item.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.recordOwnership}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Proposed events (v1): {item.subscribedEvents.join(', ')}
                  </p>
                </div>

                <div className="space-y-2.5 pt-3 border-t border-slate-100">
                  <input
                    type="url"
                    disabled={locked}
                    placeholder="https://api.example.com/webhooks/mymark-crm"
                    value={endpointDrafts[item.id] ?? ''}
                    onChange={(e) =>
                      setEndpointDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg disabled:bg-slate-50 disabled:text-slate-400"
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">
                      {item.lastSyncAt
                        ? `Updated ${formatDateShort(item.lastSyncAt)}`
                        : 'Not yet configured'}
                    </span>
                    <div className="flex items-center gap-2">
                      {item.status !== 'disconnected' && (
                        <button
                          type="button"
                          disabled={locked || savingId === item.id}
                          onClick={() => handleSaveIntegration(item, 'disconnected')}
                          className="px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Disconnect
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={locked || savingId === item.id}
                        onClick={() => handleSaveIntegration(item, 'configured')}
                        className="px-3 py-1 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                      >
                        {savingId === item.id ? 'Saving...' : 'Save Contract'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // GOVERNANCE, ADAPTIVE UX & ENTITLEMENTS
  const tenant = bootstrap.tenant;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Workspace, Commercial Model & Governance
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Configure progressive disclosure (SMB vs Enterprise), commercial entitlements, RBAC roles, and immutable audit history.
        </p>
      </div>

      {/* Adaptive Mode & Commercial Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-600" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Adaptive Experience Mode
            </h2>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Unlock Enterprise governance, multi-business-unit structures, and RBAC visibility on the exact same domain model without migrating products.
          </p>
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              disabled={updatingWorkspace}
              onClick={() => handleWorkspaceChange({ uxMode: 'smb' })}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tenant?.uxMode === 'smb'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              SMB · Focused
            </button>
            <button
              type="button"
              disabled={updatingWorkspace}
              onClick={() => handleWorkspaceChange({ uxMode: 'enterprise' })}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tenant?.uxMode === 'enterprise'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Enterprise · Full Governance
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-slate-600" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Commercial Subscription Mode
            </h2>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Active plan: <strong className="text-slate-800">{bootstrap.subscription?.planName}</strong> ({bootstrap.subscription?.billingCycle}).
          </p>
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              disabled={updatingWorkspace}
              onClick={() => handleWorkspaceChange({ commercialMode: 'standalone' })}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tenant?.commercialMode === 'standalone'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Standalone CRM
            </button>
            <button
              type="button"
              disabled={updatingWorkspace}
              onClick={() => handleWorkspaceChange({ commercialMode: 'ecosystem' })}
              className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tenant?.commercialMode === 'ecosystem'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              MyMark Ecosystem Suite
            </button>
          </div>
        </div>
      </div>

      {/* Members & invitations — only for roles that can manage the workspace (enforced again by the API). */}
      {bootstrap.user.permissions.includes('workspace:manage') && <MembersPanel />}

      {/* Configurable Entitlements Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">
          Subscription Entitlements & Usage
        </h2>
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-500">
                <th className="py-2.5 pr-4">Capability</th>
                <th className="py-2.5 px-4">Entitlement Key</th>
                <th className="py-2.5 px-4 text-right">Used / Limit</th>
                <th className="py-2.5 pl-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(governance?.entitlements ?? bootstrap.entitlements).map((ent) => (
                <tr key={ent.id}>
                  <td className="py-3 pr-4 font-medium text-slate-900">{ent.label}</td>
                  <td className="py-3 px-4 font-mono text-slate-500">{ent.featureKey}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                    {ent.usedValue} / {ent.limitValue === null ? 'Unlimited' : ent.limitValue}
                  </td>
                  <td className="py-3 pl-4 text-right">
                    <span className={ent.enabled ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                      {ent.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Enterprise RBAC & Audit Trail (Visible in Enterprise Mode or expandable) */}
      {governance && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">
              RBAC Roles & Permission Boundaries
            </h2>
            <div className="divide-y divide-slate-100 mt-1">
              {governance.roles.map((r) => (
                <div key={r.id} className="py-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">{r.name}</span>
                    <span className="font-mono text-slate-400">{r.slug}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono leading-relaxed">
                    {r.permissions.join(' · ')}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">
              Immutable Tenant Audit Log
            </h2>
            <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto mt-1">
              {governance.auditLogs.map((log) => (
                <div key={log.id} className="py-3 text-xs">
                  <div className="flex items-center justify-between gap-2 text-slate-500">
                    <span className="font-mono font-medium text-slate-800">{log.action}</span>
                    <span className="font-mono tabular-nums">{formatDateShort(log.createdAt)}</span>
                  </div>
                  <p className="text-slate-700 mt-0.5">{log.summary}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Actor: {log.actorEmail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
