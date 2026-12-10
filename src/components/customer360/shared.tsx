import React, { useEffect } from 'react';
import { AlertTriangle, Lock, X } from 'lucide-react';
import { ApiError } from '../../lib/api.ts';

export const ROLE_LABELS: Record<string, string> = {
  decision_maker: 'Decision Maker',
  approver: 'Approver',
  champion: 'Champion',
  influencer: 'Influencer',
  buyer: 'Buyer',
  detractor: 'Detractor',
  stakeholder: 'Stakeholder',
};

export const STRENGTH_LABELS: Record<string, string> = {
  strong: 'Strong',
  moderate: 'Moderate',
  weak: 'Weak',
  unknown: 'Not assessed',
};

export const RELATIONSHIP_LABELS: Record<string, string> = {
  reports_to: 'reports to',
  works_with: 'works with',
  influences: 'influences',
  sponsors: 'sponsors',
  blocks: 'blocks',
};

export const inputClass =
  'w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-900';
export const labelClass = 'block text-xs font-medium text-slate-600 mb-1';
export const primaryButton =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';
export const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';

/** Converts an API/network error into a user-facing sentence. */
export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return 'You do not have permission to do this. Ask a workspace admin for access.';
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start justify-between gap-3 p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
      <span className="inline-flex items-start gap-2">
        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="font-medium underline shrink-0 cursor-pointer">
          Retry
        </button>
      )}
    </div>
  );
}

export function ReadOnlyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
      <Lock className="w-3 h-3" aria-hidden="true" />
      {children}
    </p>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className={`bg-white border border-slate-200 rounded-xl w-full p-6 max-h-[90vh] overflow-y-auto ${wide ? 'max-w-lg' : 'max-w-md'}`}
      >
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

export function fullName(c: { firstName: string; lastName: string }) {
  return `${c.firstName} ${c.lastName}`.trim();
}

export function formatDateTime(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
