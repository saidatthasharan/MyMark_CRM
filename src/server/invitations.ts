/**
 * Workspace invitation rules (Issue #3). Pure functions: no database access, so they are unit-tested directly.
 */
import crypto from 'crypto';

export const INVITATION_TTL_DAYS = 7;

/** Roles each inviter may grant. Nobody can invite an Owner; only an Owner can invite an Admin. */
const INVITABLE_BY: Record<string, readonly string[]> = {
  owner: ['admin', 'manager', 'rep', 'viewer'],
  admin: ['manager', 'rep', 'viewer'],
};

export function invitableRoles(inviterRoleSlug: string): readonly string[] {
  return INVITABLE_BY[inviterRoleSlug] ?? [];
}

export function canInviteRole(inviterRoleSlug: string, targetRoleSlug: string): boolean {
  return invitableRoles(inviterRoleSlug).includes(targetRoleSlug);
}

/** Emails are compared trimmed and lower-cased. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 256 bits of randomness, URL-safe. The plaintext is returned to the inviter once and never stored. */
export function generateInvitationToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashInvitationToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Rejects obviously malformed tokens before touching the database. */
export function looksLikeInvitationToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function invitationExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export function invitationStatus(
  inv: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date = new Date()
): InvitationStatus {
  if (inv.acceptedAt) return 'accepted';
  if (inv.revokedAt) return 'revoked';
  if (inv.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'pending';
}

/** "priya.sharma@acme.in" -> "p***@acme.in". Used where the full address is not needed. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}
