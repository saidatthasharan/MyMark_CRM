import React, { useEffect, useState } from 'react';
import { CheckCircle2, MailWarning, UserPlus } from 'lucide-react';
import { ApiError, apiRequest, formatDateShort } from '../lib/api.ts';
import { logOut } from '../lib/firebase.ts';
import type { InvitationPreview } from '../types/crm.ts';
import { ErrorBanner, primaryButton, secondaryButton } from './customer360/shared.tsx';

interface Props {
  token: string;
  signedInEmail: string;
  /** Name of the workspace the user already belongs to, if any. */
  currentWorkspaceName: string | null;
  onJoined: () => Promise<void>;
  onDismiss: () => void;
}

export function AcceptInvitationScreen({ token, signedInEmail, currentWorkspaceName, onJoined, onDismiss }: Props) {
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acceptError, setAcceptError] = useState<{ message: string; code?: string } | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [joined, setJoined] = useState(false);

  useEffect(() => {
    apiRequest<InvitationPreview>('/api/v1/invitations/preview', { method: 'POST', body: JSON.stringify({ token }) })
      .then(setPreview)
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'This invitation link could not be loaded.'));
  }, [token]);

  const accept = async () => {
    setAccepting(true);
    setAcceptError(null);
    try {
      await apiRequest('/api/v1/invitations/accept', { method: 'POST', body: JSON.stringify({ token }) });
      setJoined(true);
      await onJoined();
    } catch (err) {
      setAcceptError({
        message: err instanceof Error ? err.message : 'Could not accept the invitation.',
        code: err instanceof ApiError ? err.code : undefined,
      });
      setAccepting(false);
    }
  };

  const usable = preview?.status === 'pending';
  const wrongAccount = acceptError?.code === 'email_mismatch' || acceptError?.code === 'email_unverified';

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-slate-600" aria-hidden="true" />
          <h1 className="font-display text-base font-semibold text-slate-900">Workspace invitation</h1>
        </div>

        {!preview && !loadError && <p className="text-sm text-slate-500">Checking your invitation…</p>}
        {loadError && <ErrorBanner message={loadError} />}

        {preview && (
          <div className="space-y-2 text-sm">
            <p className="text-slate-700">
              You have been invited to join <strong className="text-slate-900">{preview.workspaceName}</strong> as{' '}
              <strong className="text-slate-900">{preview.roleName}</strong>.
            </p>
            <p className="text-xs text-slate-500">
              Sent to {preview.invitedEmailHint} · you are signed in as {signedInEmail}
              {usable && <> · expires {formatDateShort(preview.expiresAt)}</>}
            </p>
            {!usable && (
              <ErrorBanner
                message={
                  preview.status === 'expired'
                    ? 'This invitation has expired. Ask your administrator for a new link.'
                    : preview.status === 'revoked'
                      ? 'This invitation was withdrawn by an administrator.'
                      : 'This invitation has already been used.'
                }
              />
            )}
          </div>
        )}

        {currentWorkspaceName && usable && (
          <p className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
            <MailWarning className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            Your account already belongs to {currentWorkspaceName}. Moving between workspaces is not supported yet.
          </p>
        )}

        {acceptError && <ErrorBanner message={acceptError.message} />}
        {joined && (
          <p className="flex items-center gap-2 text-sm text-emerald-700">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Joined. Opening your workspace…
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {wrongAccount && (
            <button type="button" className={secondaryButton} onClick={() => logOut()}>
              Sign in with a different account
            </button>
          )}
          <button type="button" className={secondaryButton} onClick={onDismiss}>
            {currentWorkspaceName ? 'Back to my workspace' : 'Not now'}
          </button>
          {usable && !currentWorkspaceName && !joined && !(acceptError && acceptError.code !== 'state_changed') && (
            <button type="button" className={primaryButton} onClick={accept} disabled={accepting}>
              {accepting ? 'Joining…' : `Join ${preview?.workspaceName ?? 'workspace'}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
