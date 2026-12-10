import { describe, expect, it } from 'vitest';
import {
  deriveCommitmentStatus,
  isOutstandingCommitment,
  validateCommitmentTransition,
} from '../../src/server/ledger.ts';

describe('deriveCommitmentStatus', () => {
  it('shows open and at-risk items past due as overdue', () => {
    expect(deriveCommitmentStatus('open', '2026-01-01', '2026-01-02')).toBe('overdue');
    expect(deriveCommitmentStatus('at_risk', '2026-01-01', '2026-01-02')).toBe('overdue');
  });
  it('does not mark items due today as overdue', () => {
    expect(deriveCommitmentStatus('open', '2026-01-02', '2026-01-02')).toBe('open');
  });
  it('never marks proposed, completed or cancelled items overdue', () => {
    for (const s of ['proposed', 'completed', 'cancelled']) {
      expect(deriveCommitmentStatus(s, '2020-01-01', '2026-01-02')).toBe(s);
    }
  });
});

describe('isOutstandingCommitment', () => {
  it('excludes proposed (unreviewed AI) and closed commitments', () => {
    expect(isOutstandingCommitment('proposed')).toBe(false);
    expect(isOutstandingCommitment('completed')).toBe(false);
    expect(isOutstandingCommitment('cancelled')).toBe(false);
    expect(isOutstandingCommitment('open')).toBe(true);
    expect(isOutstandingCommitment('overdue')).toBe(true);
  });
});

describe('validateCommitmentTransition', () => {
  it('lets a proposed commitment be confirmed or dismissed only', () => {
    expect(validateCommitmentTransition({ from: 'proposed', to: 'open' })).toBeNull();
    expect(validateCommitmentTransition({ from: 'proposed', to: 'cancelled', cancelReason: 'Not a real promise' })).toBeNull();
    expect(validateCommitmentTransition({ from: 'proposed', to: 'completed', completionEvidence: 'x' })).toMatch(/cannot/);
  });
  it('requires completion notes', () => {
    expect(validateCommitmentTransition({ from: 'open', to: 'completed' })).toMatch(/notes are required/);
    expect(validateCommitmentTransition({ from: 'open', to: 'completed', completionEvidence: '   ' })).toMatch(/notes are required/);
    expect(validateCommitmentTransition({ from: 'open', to: 'completed', completionEvidence: 'Sent PDF' })).toBeNull();
  });
  it('requires a cancel reason', () => {
    expect(validateCommitmentTransition({ from: 'open', to: 'cancelled' })).toMatch(/reason is required/);
  });
  it('allows reopening completed or cancelled items', () => {
    expect(validateCommitmentTransition({ from: 'completed', to: 'open' })).toBeNull();
    expect(validateCommitmentTransition({ from: 'cancelled', to: 'open' })).toBeNull();
  });
  it('treats a no-op as valid', () => {
    expect(validateCommitmentTransition({ from: 'open', to: 'open' })).toBeNull();
  });
});
