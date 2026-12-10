import React, { useEffect, useState } from 'react';
import { ArrowRightCircle, Plus, Upload, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { LeadRecord } from '../types/crm.ts';

interface LeadsViewProps {
  onConvertedAccount: (accountId: number) => void;
}

export function LeadsView({ onConvertedAccount }: LeadsViewProps) {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [showNewModal, setShowNewModal] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [convertingLead, setConvertingLead] = useState<LeadRecord | null>(null);

  const loadLeads = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ leads: LeadRecord[] }>('/api/v1/leads');
      setLeads(data.leads);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeads();
  }, []);

  const handleStatusChange = async (id: number, status: LeadRecord['status']) => {
    await apiRequest(`/api/v1/leads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadLeads();
  };

  const filtered = leads.filter((l) => (statusFilter === 'all' ? true : l.status === statusFilter));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">Leads</h1>
          <p className="text-sm text-slate-500 mt-1">
            Capture, qualify by commercial fit and intent, and convert into Accounts and Opportunities.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowCsvModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>CSV Import</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Capture Lead</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {['all', 'new', 'contacted', 'qualified', 'converted'].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize cursor-pointer ${
              statusFilter === s
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-3 px-4">Lead & Company</th>
              <th className="py-3 px-4">Source</th>
              <th className="py-3 px-4">Qualification Signals</th>
              <th className="py-3 px-4 text-right">Fit Score</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-400">
                  Loading leads...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500">
                  No leads in this view. Capture a lead manually or paste CSV rows.
                </td>
              </tr>
            ) : (
              filtered.map((lead) => (
                <tr key={lead.id} className="hover:bg-slate-50">
                  <td className="py-3.5 px-4">
                    <p className="font-medium text-slate-900">
                      {lead.firstName} {lead.lastName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {lead.companyName} {lead.email ? `· ${lead.email}` : ''}
                    </p>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 capitalize">
                    {lead.source.replace('_', ' ')}
                    {lead.campaign && <p className="text-slate-400">{lead.campaign}</p>}
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 max-w-xs">
                    <p className="capitalize">
                      Intent:{' '}
                      <span
                        className={
                          lead.buyingIntent === 'high'
                            ? 'text-emerald-700 font-semibold'
                            : 'text-slate-800 font-medium'
                        }
                      >
                        {lead.buyingIntent}
                      </span>
                      {lead.timeline ? ` · ${lead.timeline}` : ''}
                    </p>
                    {lead.requirements && (
                      <p className="text-slate-500 line-clamp-1 mt-0.5">{lead.requirements}</p>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                    {lead.fitScore}/100
                  </td>
                  <td className="py-3.5 px-4">
                    {lead.status === 'converted' ? (
                      <span className="text-xs font-medium text-emerald-700">Converted</span>
                    ) : (
                      <select
                        value={lead.status}
                        onChange={(e) =>
                          handleStatusChange(lead.id, e.target.value as LeadRecord['status'])
                        }
                        className="text-xs border border-slate-200 rounded-md px-2 py-1 bg-white"
                      >
                        <option value="new">New</option>
                        <option value="contacted">Contacted</option>
                        <option value="qualified">Qualified</option>
                        <option value="unqualified">Unqualified</option>
                      </select>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    {lead.status === 'converted' && lead.convertedAccountId ? (
                      <button
                        type="button"
                        onClick={() => onConvertedAccount(lead.convertedAccountId!)}
                        className="text-xs font-medium text-slate-700 hover:text-slate-900 underline cursor-pointer"
                      >
                        Open Account
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConvertingLead(lead)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                      >
                        <ArrowRightCircle className="w-3.5 h-3.5" />
                        <span>Convert</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showNewModal && (
        <CaptureLeadModal
          onClose={() => setShowNewModal(false)}
          onSaved={async () => {
            setShowNewModal(false);
            await loadLeads();
          }}
        />
      )}

      {showCsvModal && (
        <CsvImportModal
          onClose={() => setShowCsvModal(false)}
          onImported={async () => {
            setShowCsvModal(false);
            await loadLeads();
          }}
        />
      )}

      {convertingLead && (
        <ConvertLeadModal
          lead={convertingLead}
          onClose={() => setConvertingLead(null)}
          onConverted={async (accountId) => {
            setConvertingLead(null);
            await loadLeads();
            onConvertedAccount(accountId);
          }}
        />
      )}
    </div>
  );
}

function CaptureLeadModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [source, setSource] = useState('manual');
  const [buyingIntent, setBuyingIntent] = useState<'high' | 'medium' | 'low'>('high');
  const [requirements, setRequirements] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/v1/leads', {
        method: 'POST',
        body: JSON.stringify({
          firstName,
          lastName,
          companyName,
          email,
          source,
          buyingIntent,
          fitScore: buyingIntent === 'high' ? 84 : buyingIntent === 'medium' ? 68 : 45,
          requirements,
        }),
      });
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">Capture New Lead</h2>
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
          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Company name"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
            <input
              type="email"
              placeholder="Work email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="manual">Manual Entry</option>
              <option value="web_form">Website Form</option>
              <option value="referral">Referral</option>
              <option value="campaign">Campaign</option>
              <option value="sales_agent_iq">Sales Agent IQ</option>
            </select>
            <select
              value={buyingIntent}
              onChange={(e) => setBuyingIntent(e.target.value as 'high' | 'medium' | 'low')}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="high">High Buying Intent</option>
              <option value="medium">Medium Buying Intent</option>
              <option value="low">Low Buying Intent</option>
            </select>
          </div>
          <textarea
            rows={3}
            placeholder="Commercial requirements & timeline..."
            value={requirements}
            onChange={(e) => setRequirements(e.target.value)}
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
              {saving ? 'Saving...' : 'Save Lead'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CsvImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => Promise<void>;
}) {
  const [csvText, setCsvText] = useState(
    'Priya,Nair,Southern MedSupply,priya@southernmed.in,high\nArjun,Verma,Bharat Precision Tools,arjun@bharattools.in,medium'
  );
  const [importing, setImporting] = useState(false);

  const handleImport = async () => {
    setImporting(true);
    try {
      const lines = csvText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const [firstName, lastName, companyName, email, intent] = line
          .split(',')
          .map((s) => s.trim());
        if (firstName && lastName && companyName) {
          await apiRequest('/api/v1/leads', {
            method: 'POST',
            body: JSON.stringify({
              firstName,
              lastName,
              companyName,
              email: email || '',
              source: 'csv',
              buyingIntent: intent === 'high' || intent === 'low' ? intent : 'medium',
              fitScore: intent === 'high' ? 82 : 68,
            }),
          });
        }
      }
      await onImported();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">Import Leads (CSV)</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 mt-3">
          Format per line: <span className="font-mono">FirstName, LastName, Company, Email, Intent(high|medium|low)</span>
        </p>
        <textarea
          rows={5}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="mt-2 w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
        />
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            disabled={importing}
            onClick={handleImport}
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            {importing ? 'Importing...' : 'Import Rows'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ConvertLeadModal({
  lead,
  onClose,
  onConverted,
}: {
  lead: LeadRecord;
  onClose: () => void;
  onConverted: (accountId: number) => Promise<void>;
}) {
  const [opportunityName, setOpportunityName] = useState(`${lead.companyName} — Commercial Rollout`);
  const [amount, setAmount] = useState('1200000');
  const [submitting, setSubmitting] = useState(false);

  const handleConvert = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{ account: { id: number } }>(`/api/v1/leads/${lead.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ opportunityName, amount }),
      });
      await onConverted(res.account.id);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Convert Lead to Account & Deal
          </h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleConvert} className="mt-4 space-y-3">
          <p className="text-xs text-slate-600 leading-relaxed">
            Creates an Account for <strong>{lead.companyName}</strong>, maps{' '}
            <strong>
              {lead.firstName} {lead.lastName}
            </strong>{' '}
            as primary Decision Maker, carries requirements into Customer Memory, and opens a
            Qualification opportunity.
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Opportunity name
            </label>
            <input
              type="text"
              required
              value={opportunityName}
              onChange={(e) => setOpportunityName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Estimated value
            </label>
            <input
              type="number"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              {submitting ? 'Converting...' : 'Convert Lead'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
