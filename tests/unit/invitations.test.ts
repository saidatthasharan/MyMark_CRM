import { describe, expect, it } from 'vitest';
import {
  canInviteRole,
  generateInvitationToken,
  hashInvitationToken,
  invitableRoles,
  invitationExpiry,
  invitationStatus,
  looksLikeInvitationToken,
  maskEmail,
  normaliseEmail,
} from '../../src/server/invitations.ts';

describe('invitation role policy', () => {
  it('owner can invite admin, manager, rep and viewer — never owner', () => {
    expect(invitableRoles('owner')).toEqual(['admin', 'manager', 'rep', 'viewer']);
    expect(canInviteRole('owner', 'owner')).toBe(false);
  });
  it('admin can invite manager, rep and viewer only', () => {
    expect(invitableRoles('admin')).toEqual(['manager', 'rep', 'viewer']);
    expect(canInviteRole('admin', 'admin')).toBe(false);
    expect(canInviteRole('admin', 'owner')).toBe(false);
  });
  it('other roles cannot invite anyone', () => {
    for (const slug of ['manager', 'rep', 'viewer', 'custom', '']) expect(invitableRoles(slug)).toEqual([]);
  });
});

describe('invitation tokens', () => {
  it('are 256-bit, URL-safe and unique', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateInvitationToken()));
    expect(tokens.size).toBe(200);
    for (const t of tokens) expect(looksLikeInvitationToken(t)).toBe(true);
  });
  it('are stored as a SHA-256 hash that does not contain the token', () => {
    const t = generateInvitationToken();
    const h = hashInvitationToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
    expect(hashInvitationToken(t)).toBe(h);
  });
  it('malformed tokens are rejected before any lookup', () => {
    for (const bad of ['', 'abc', 'x'.repeat(44), "'; DROP TABLE users; --".padEnd(43, 'a'), null, 42]) {
      expect(looksLikeInvitationToken(bad)).toBe(false);
    }
  });
});

describe('invitation status and expiry', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  it('expires after 7 days', () => {
    expect(invitationExpiry(now).toISOString()).toBe('2026-12-17T12:00:00.000Z');
  });
  it('derives status with accepted > revoked > expired > pending', () => {
    const base = { acceptedAt: null, revokedAt: null, expiresAt: new Date('2026-12-11T00:00:00Z') };
    expect(invitationStatus(base, now)).toBe('pending');
    expect(invitationStatus({ ...base, expiresAt: now }, now)).toBe('expired');
    expect(invitationStatus({ ...base, revokedAt: now }, now)).toBe('revoked');
    expect(invitationStatus({ ...base, revokedAt: now, acceptedAt: now }, now)).toBe('accepted');
  });
});

describe('email handling', () => {
  it('normalises case and whitespace', () => {
    expect(normaliseEmail('  Priya.Sharma@Acme.IN ')).toBe('priya.sharma@acme.in');
  });
  it('masks addresses shown to invitees', () => {
    expect(maskEmail('priya.sharma@acme.in')).toBe('p***@acme.in');
    expect(maskEmail('broken')).toBe('***');
  });
});
