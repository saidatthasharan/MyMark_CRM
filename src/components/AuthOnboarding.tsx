import React, { useState } from 'react';
import { ArrowRight, Building2, Check, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import { apiRequest } from '../lib/api.ts';
import type { CommercialMode, UxMode } from '../types/crm.ts';

export function SignInScreen({ invitationPending = false }: { invitationPending?: boolean } = {}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex flex-col justify-between px-6 py-10">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900">
          MyMark CRM
        </span>
        <span className="text-xs text-slate-500">
          Customer Relationship Operating System
        </span>
      </header>

      <main className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-center my-12">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-xs font-medium text-slate-500 tracking-wide">
            Simplicity · Intelligence · Execution
          </p>
          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] [text-wrap:balance]">
            Know your customers. Understand every interaction. Execute every opportunity.
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            Traditional CRM stores customer information. MyMark CRM maintains an evidence-backed
            relationship memory, tracks every customer commitment, and adapts cleanly from agile
            SMB teams to governed enterprise organisations.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-slate-200">
            <div>
              <p className="text-sm font-semibold text-slate-900">Customer 360 Memory</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Separates verified facts, AI inferences, and source conversations with provenance.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Commitment Tracking</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Captures promises across English and Indian languages before deadlines slip.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Standalone or Suite</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Operates independently or integrates cleanly with the MyMark ecosystem.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <h2 className="font-display text-xl font-semibold text-slate-900">
              Sign in to your workspace
            </h2>
            <p className="text-sm text-slate-500 mt-1.5">
              Authenticate with your Google account to create or access your tenant-isolated CRM.
            </p>

            {invitationPending && (
              <p className="mt-4 p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-xs text-indigo-800">
                You have a workspace invitation. Sign in with the email address it was sent to, and you can join
                after signing in.
              </p>
            )}

            {error && (
              <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              disabled={loading}
              className="mt-6 w-full flex items-center justify-center gap-3 px-4 py-3 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 space-y-2 text-xs text-slate-500">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Cryptographic token verification & strict tenant isolation</span>
              </div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Permission-aware AI Copilot with human approval gates</span>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto flex items-center justify-between text-xs text-slate-400 border-t border-slate-200 pt-5">
        <span>MyMark CRM</span>
        <span>PostgreSQL-backed · Multi-Tenant Architecture</span>
      </footer>
    </div>
  );
}

interface OnboardingProps {
  userEmail: string;
  userName: string;
  onComplete: () => Promise<void>;
}

export function OnboardingScreen({ userEmail, userName, onComplete }: OnboardingProps) {
  const [orgName, setOrgName] = useState('');
  const [industry, setIndustry] = useState('B2B Manufacturing & Services');
  const [commercialMode, setCommercialMode] = useState<CommercialMode>('standalone');
  const [uxMode, setUxMode] = useState<UxMode>('smb');
  const [currency, setCurrency] = useState('INR');
  const [seedSampleData, setSeedSampleData] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (orgName.trim().length < 2) {
      setError('Please enter your organisation name.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest('/api/v1/onboarding', {
        method: 'POST',
        body: JSON.stringify({
          organisationName: orgName.trim(),
          industry: industry.trim(),
          commercialMode,
          uxMode,
          currency,
          seedSampleData,
        }),
      });
      await onComplete();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center px-6 py-12">
      <div className="max-w-2xl w-full bg-white border border-slate-200 rounded-xl p-8 sm:p-10">
        <div className="flex items-center justify-between pb-6 border-b border-slate-100">
          <div>
            <p className="text-xs font-medium text-slate-500">Workspace Setup</p>
            <h1 className="font-display text-2xl font-bold text-slate-900 mt-1">
              Configure your MyMark CRM organisation
            </h1>
          </div>
          <span className="text-xs text-slate-500 font-mono">{userEmail}</span>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Organisation name
              </label>
              <input
                type="text"
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g., Horizon Industrial Systems"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Primary industry
              </label>
              <input
                type="text"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">
              Commercial configuration (can be changed anytime)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCommercialMode('standalone')}
                className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                  commercialMode === 'standalone'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-600" />
                    Standalone CRM
                  </span>
                  {commercialMode === 'standalone' && <Check className="w-4 h-4 text-slate-900" />}
                </div>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  Operates completely independently with full pipeline, AI memory, workflows, and APIs.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setCommercialMode('ecosystem')}
                className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                  commercialMode === 'ecosystem'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-slate-600" />
                    MyMark Ecosystem
                  </span>
                  {commercialMode === 'ecosystem' && <Check className="w-4 h-4 text-slate-900" />}
                </div>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  Enables governed integration contracts with ERP Ops, ProcureIQ, RevOps IQ, Sales Agent IQ & Urbana.
                </p>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-2">
                Interface complexity (progressive disclosure)
              </label>
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setUxMode('smb')}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    uxMode === 'smb'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  SMB · Fast & Simple
                </button>
                <button
                  type="button"
                  onClick={() => setUxMode('enterprise')}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    uxMode === 'enterprise'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Enterprise · Governance
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">
                Primary currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-slate-900"
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="AED">AED</option>
              </select>
            </div>
          </div>

          <label className="flex items-start gap-3 p-4 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50 transition-colors">
            <input
              type="checkbox"
              checked={seedSampleData}
              onChange={(e) => setSeedSampleData(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 accent-slate-900"
            />
            <div>
              <span className="text-sm font-medium text-slate-900">
                Populate starter Indian B2B accounts, deals, multilingual interactions & commitments
              </span>
              <p className="text-xs text-slate-500 mt-0.5">
                Writes editable records to your PostgreSQL workspace so you can evaluate Customer 360 and AI Copilot right away. Uncheck to start completely blank.
              </p>
            </div>
          </label>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-slate-500">Owner: {userName}</span>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <span>{submitting ? 'Provisioning workspace...' : 'Launch MyMark CRM'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
