import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';

interface SearchResults {
  accounts: Array<{ id: number; name: string; industry: string | null; city: string | null }>;
  contacts: Array<{ id: number; accountId: number; firstName: string; lastName: string; jobTitle: string | null }>;
  leads: Array<{ id: number; firstName: string; lastName: string; companyName: string; status: string }>;
  opportunities: Array<{ id: number; accountId: number; name: string; stage: string }>;
  commitments: Array<{ id: number; accountId: number; title: string; dueDate: string }>;
}

interface CommandSearchProps {
  open: boolean;
  onClose: () => void;
  onOpenAccount: (accountId: number) => void;
  onNavigate: (tab: string) => void;
}

export function CommandSearchModal({
  open,
  onClose,
  onOpenAccount,
  onNavigate,
}: CommandSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      if (!query.trim()) {
        setResults(null);
        return;
      }
      setLoading(true);
      try {
        const data = await apiRequest<SearchResults>(
          `/api/v1/search?q=${encodeURIComponent(query.trim())}`
        );
        setResults(data);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  const hasAny =
    results &&
    (results.accounts.length > 0 ||
      results.contacts.length > 0 ||
      results.leads.length > 0 ||
      results.opportunities.length > 0 ||
      results.commitments.length > 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-start justify-center pt-20 px-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-xl w-full overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search accounts, stakeholders, leads, deals, or commitments..."
            className="flex-1 text-sm text-slate-900 focus:outline-none"
          />
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-3 space-y-4">
          {!query.trim() ? (
            <p className="text-xs text-slate-500 px-2 py-4">
              Type to search across all authorised records in your workspace. Press Esc to close.
            </p>
          ) : loading ? (
            <p className="text-xs text-slate-400 px-2 py-4">Searching...</p>
          ) : !hasAny ? (
            <p className="text-xs text-slate-500 px-2 py-4">No matching CRM records found.</p>
          ) : (
            <>
              {results.accounts.length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-slate-400 px-2 mb-1">Accounts</p>
                  {results.accounts.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        onOpenAccount(a.id);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 text-xs cursor-pointer"
                    >
                      <span className="font-medium text-slate-900">{a.name}</span>
                      <span className="text-slate-500">
                        {' '}
                        · {a.industry || 'Account'} {a.city ? `· ${a.city}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {results.opportunities.length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-slate-400 px-2 mb-1">Opportunities</p>
                  {results.opportunities.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => {
                        onOpenAccount(o.accountId);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 text-xs cursor-pointer"
                    >
                      <span className="font-medium text-slate-900">{o.name}</span>
                      <span className="text-slate-500 capitalize"> · {o.stage.replace('_', ' ')}</span>
                    </button>
                  ))}
                </div>
              )}

              {results.contacts.length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-slate-400 px-2 mb-1">Stakeholders</p>
                  {results.contacts.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onOpenAccount(c.accountId);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 text-xs cursor-pointer"
                    >
                      <span className="font-medium text-slate-900">
                        {c.firstName} {c.lastName}
                      </span>
                      {c.jobTitle && <span className="text-slate-500"> · {c.jobTitle}</span>}
                    </button>
                  ))}
                </div>
              )}

              {results.leads.length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-slate-400 px-2 mb-1">Leads</p>
                  {results.leads.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        onNavigate('leads');
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 text-xs cursor-pointer"
                    >
                      <span className="font-medium text-slate-900">
                        {l.firstName} {l.lastName}
                      </span>
                      <span className="text-slate-500"> · {l.companyName}</span>
                    </button>
                  ))}
                </div>
              )}

              {results.commitments.length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-slate-400 px-2 mb-1">Commitments</p>
                  {results.commitments.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onOpenAccount(c.accountId);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 text-xs cursor-pointer"
                    >
                      <span className="font-medium text-slate-900">{c.title}</span>
                      <span className="text-slate-500 font-mono"> · Due {c.dueDate}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
