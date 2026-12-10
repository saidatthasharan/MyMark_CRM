/**
 * Commitment ledger rules (pure functions, unit-tested in tests/unit/ledger.test.ts).
 *
 * Stored statuses:
 *   proposed  – AI-extracted, awaiting human review; NOT counted as open work
 *   open      – confirmed and in progress
 *   at_risk   – confirmed, flagged by a user as at risk
 *   overdue   – legacy stored value (older rows); also derived for open/at_risk past due
 *   completed – delivered; completion notes required
 *   cancelled – dismissed or withdrawn; reason required
 */
export const COMMITMENT_STATUSES = ['proposed', 'open', 'at_risk', 'overdue', 'completed', 'cancelled'] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

export const COMMITMENT_SOURCES = ['manual', 'ai_extraction', 'copilot'] as const;
export type CommitmentSource = (typeof COMMITMENT_SOURCES)[number];

/** Status to display: open/at-risk commitments whose due date has passed are shown as overdue. */
export function deriveCommitmentStatus(status: string, dueDate: string, todayIso: string): string {
  if ((status === 'open' || status === 'at_risk') && dueDate < todayIso) return 'overdue';
  return status;
}

/** Counts as outstanding work (dashboards, account counters). Proposed items are excluded until confirmed. */
export function isOutstandingCommitment(status: string): boolean {
  return status === 'open' || status === 'at_risk' || status === 'overdue';
}

const ALLOWED_TRANSITIONS: Record<string, readonly string[]> = {
  proposed: ['open', 'cancelled'],
  open: ['at_risk', 'completed', 'cancelled'],
  at_risk: ['open', 'completed', 'cancelled'],
  overdue: ['open', 'at_risk', 'completed', 'cancelled'],
  completed: ['open'], // reopen
  cancelled: ['open'], // restore
};

export interface CommitmentTransitionInput {
  from: string;
  to: string;
  completionEvidence?: string | null;
  cancelReason?: string | null;
}

/** Returns an error message when the transition is not allowed, otherwise null. */
export function validateCommitmentTransition(input: CommitmentTransitionInput): string | null {
  const { from, to } = input;
  if (from === to) return null;
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) return `A ${from.replace('_', ' ')} commitment cannot be moved to ${to.replace('_', ' ')}.`;
  if (to === 'completed' && !input.completionEvidence?.trim()) {
    return 'Completion notes are required to mark a commitment completed.';
  }
  if (to === 'cancelled' && !input.cancelReason?.trim()) {
    return 'A reason is required to cancel or dismiss a commitment.';
  }
  return null;
}
