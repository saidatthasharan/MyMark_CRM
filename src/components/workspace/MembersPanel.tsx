import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, Mail, RotateCw, UserPlus, Users, XCircle } from 'lucide-react';
import { ApiError, apiRequest, formatDateShort } from '../../lib/api.ts';
import type { InvitationStatus, WorkspaceInvitation, WorkspaceMember } from '../../types/crm.ts';
import { ErrorBanner, inputClass, labelClass, Modal, primaryButton, secondaryButton } from '../customer360/shared.tsx';

const ROLE_OPTION_LABELS: Record<string, string> = {
  admin: 'Enterprise Admin — manages settings, workflows, integrations and members',
  manager: 'Revenue Manager — sells and approves deals',
  rep: 'Account Executive — works accounts, leads and deals',
  viewer: 'Read-Only Observer — can view, cannot change',
};

const STATUS_STYLES: Record<InvitationStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  accepted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  revoked: 'bg-slate-100 text-slate-500 border-slate-200',
  expired: 'bg-red-50 text-red-700 border-red-200',
};

function message(err: unknown, fallback: string) {
  if (err instanceof ApiError || err instanceof Error) return err.message || fallback;
  return fallback;
}

/** Invitation links carry the token in the URL fragment (#…), which browsers never send to servers or in Referer headers. */
export function buildInviteLink(token: string) {
  return `${window.location.origin}/#invite=${token}`;
}

export function MembersPanel() {
  const [members, setMembers] = useState<WorkspaceMember[] | null>(null);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[] | null>(null);
  const [invitableRoles, setInvitableRoles] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [issuedLink, setIssuedLink] = useState<{ email: string; link: string } | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [m, i] = await Promise.all([
        apiRequest<{ members: WorkspaceMember[]; invitableRoles: string[] }>('/api/v1/workspace/members'),
        apiRequest<{ invitations: WorkspaceInvitation[] }>('/api/v1/workspace/invitations'),
      ]);
      setMembers(m.members);
      setInvitableRoles(m.invitableRoles);
      setInvitations(i.invitations);
    } catch (err) {
      setLoadError(message(err, 'Could not load workspace members.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (inv: WorkspaceInvitation, action: 'revoke' | 'resend') => {
    if (action === 'revoke' && !window.confirm(`Withdraw the invitation for ${inv.email}? Their link will stop working.`)) return;
    setBusyId(inv.id);
    setActionError(null);
    try {
      const res = await apiRequest<{ token?: string }>(`/api/v1/workspace/invitations/${inv.id}/${action}`, { method: 'POST' });
      if (action === 'resend' && res.token) setIssuedLink({ email: inv.email, link: buildInviteLink(res.token) });
      await load();
    } catch (err) {
      setActionError(message(err, `Could not ${action} the invitation.`));
    } finally {
      setBusyId(null);
    }
  };

  const shownInvitations = (invitations ?? []).filter((i) => filter === 'all' || i.status === 'pending' || i.status === 'expired');

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5" aria-labelledby="members-heading">
      <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <h2 id="members-heading" className="font-display text-sm font-semibold text-slate-900">
              Workspace Members & Invitations
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Invite teammates into this workspace. Each invitation is a single-use link that expires in 7 days.
          </p>
        </div>
        {invitableRoles.length > 0 && (
          <button type="button" className={primaryButton} onClick={() => setShowInvite(true)}>
            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" /> Invite teammate
          </button>
        )}
      </div>

      {loadError && <ErrorBanner message={loadError} onRetry={load} />}
      {actionError && <ErrorBanner message={actionError} />}
      {!loadError && members === null && <p className="text-xs text-slate-500">Loading members…</p>}

      {members && (
        <div>
          <h3 className="text-xs font-semibold text-slate-700 mb-2">Members ({members.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500">
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 px-4 font-medium">Email</th>
                  <th className="py-2 px-4 font-medium">Role</th>
                  <th className="py-2 pl-4 font-medium text-right">Last active</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">
                      {m.fullName} {m.isYou && <span className="text-slate-400 font-normal">(you)</span>}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{m.email}</td>
                    <td className="py-2.5 px-4 text-slate-700">{m.roleName ?? 'No role'}</td>
                    <td className="py-2.5 pl-4 text-right font-mono tabular-nums text-slate-500">{formatDateShort(m.lastLoginAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {invitations && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold text-slate-700">Invitations</h3>
            <div className="flex gap-1 p-0.5 bg-slate-100 rounded-md text-[11px]" role="group" aria-label="Invitation filter">
              {(['open', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={`px-2 py-1 rounded cursor-pointer ${filter === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                >
                  {f === 'open' ? 'Open' : 'All history'}
                </button>
              ))}
            </div>
          </div>
          {shownInvitations.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              {invitations.length === 0
                ? 'No invitations yet. Invite a teammate to give them access to this workspace.'
                : 'No open invitations. Switch to “All history” to see accepted and withdrawn ones.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {shownInvitations.map((inv) => {
                const manageable = invitableRoles.includes(inv.roleSlug);
                const open = inv.status === 'pending' || inv.status === 'expired';
                return (
                  <li key={inv.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        <span className="font-medium text-slate-900 truncate">{inv.email}</span>
                        <span className={`px-1.5 py-0.5 border rounded text-[10px] font-medium capitalize ${STATUS_STYLES[inv.status]}`}>
                          {inv.status}
                        </span>
                      </div>
                      <p className="text-slate-500 mt-0.5">
                        {inv.roleName}
                        {inv.invitedByName && <> · invited by {inv.invitedByName}</>}
                        {inv.status === 'pending' && <> · expires {formatDateShort(inv.expiresAt)}</>}
                        {inv.status === 'expired' && <> · expired {formatDateShort(inv.expiresAt)}</>}
                        {inv.status === 'accepted' && <> · joined {formatDateShort(inv.acceptedAt)}</>}
                        {inv.status === 'revoked' && <> · withdrawn {formatDateShort(inv.revokedAt)}</>}
                        {inv.sendCount > 1 && <> · link issued {inv.sendCount}×</>}
                      </p>
                    </div>
                    {open && manageable && (
                      <div className="flex gap-2">
                        <button type="button" className={secondaryButton} disabled={busyId === inv.id} onClick={() => act(inv, 'resend')}>
                          <RotateCw className="w-3 h-3" aria-hidden="true" /> New link
                        </button>
                        <button type="button" className={secondaryButton} disabled={busyId === inv.id} onClick={() => act(inv, 'revoke')}>
                          <XCircle className="w-3 h-3" aria-hidden="true" /> Revoke
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {showInvite && (
        <InviteModal
          roles={invitableRoles}
          onClose={() => setShowInvite(false)}
          onCreated={async (email, token) => {
            setShowInvite(false);
            setIssuedLink({ email, link: buildInviteLink(token) });
            await load();
          }}
        />
      )}
      {issuedLink && <LinkModal {...issuedLink} onClose={() => setIssuedLink(null)} />}
    </div>
  );
}

function InviteModal({
  roles,
  onClose,
  onCreated,
}: {
  roles: string[];
  onClose: () => void;
  onCreated: (email: string, token: string) => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [roleSlug, setRoleSlug] = useState(roles.includes('rep') ? 'rep' : roles[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ invitation: WorkspaceInvitation; token: string }>('/api/v1/workspace/invitations', {
        method: 'POST',
        body: JSON.stringify({ email, roleSlug }),
      });
      await onCreated(res.invitation.email, res.token);
    } catch (err) {
      setError(message(err, 'Could not create the invitation.'));
      setSaving(false);
    }
  };

  return (
    <Modal title="Invite a teammate" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="invite-email" className={labelClass}>Work email</label>
          <input
            id="invite-email"
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
            placeholder="name@company.com"
          />
          <p className="text-[11px] text-slate-500 mt-1">They must sign in with exactly this address, and it must be verified.</p>
        </div>
        <div>
          <label htmlFor="invite-role" className={labelClass}>Role</label>
          <select id="invite-role" value={roleSlug} onChange={(e) => setRoleSlug(e.target.value)} className={inputClass}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_OPTION_LABELS[r] ?? r}
              </option>
            ))}
          </select>
        </div>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className={secondaryButton} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryButton} disabled={saving || !email.trim()}>
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" /> {saving ? 'Creating…' : 'Create invitation link'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function LinkModal({ email, link, onClose }: { email: string; link: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Modal title="Invitation link ready" onClose={onClose}>
      <div className="space-y-4 text-xs">
        <p className="text-slate-600">
          Send this link to <strong className="text-slate-900">{email}</strong> yourself (email, chat). It works once, expires in 7 days,
          and <strong>will not be shown again</strong> — if it is lost, use “New link”.
        </p>
        <div className="flex gap-2">
          <input readOnly value={link} aria-label="Invitation link" className={`${inputClass} font-mono text-[11px]`} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className={primaryButton} onClick={copy}>
            {copied ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <p className="text-slate-500">Anyone with this link can see the workspace name, but only {email} can use it to join.</p>
        <div className="flex justify-end">
          <button type="button" className={secondaryButton} onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  );
}
