import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { accounts, contacts, opportunities, users } from '../db/schema.ts';

type Executor = Pick<typeof db, 'select'>;

/** Active (not archived) account in the caller's tenant, or null. */
export async function findActiveAccount(tenantId: number, accountId: number, exec: Executor = db) {
  const [acc] = await exec
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.tenantId, tenantId), isNull(accounts.deletedAt)))
    .limit(1);
  return acc ?? null;
}

/**
 * Verifies that IDs supplied in a request body belong to the caller's tenant and,
 * when an accountId is given, to that same account. Foreign keys alone only check
 * that a row exists somewhere — not that it belongs to this tenant (audit finding S2).
 * Returns an error message, or null when everything is valid.
 */
export async function validateLinkedRecords(
  params: {
    tenantId: number;
    accountId?: number | null;
    contactId?: number | null;
    opportunityId?: number | null;
    userId?: number | null;
  },
  exec: Executor = db
): Promise<string | null> {
  const { tenantId, accountId } = params;

  if (params.contactId != null) {
    const [c] = await exec
      .select({ id: contacts.id, accountId: contacts.accountId })
      .from(contacts)
      .where(and(eq(contacts.id, params.contactId), eq(contacts.tenantId, tenantId), isNull(contacts.deletedAt)))
      .limit(1);
    if (!c) return 'Linked contact was not found in this workspace.';
    if (accountId != null && c.accountId !== accountId) return 'Linked contact belongs to a different account.';
  }

  if (params.opportunityId != null) {
    const [o] = await exec
      .select({ id: opportunities.id, accountId: opportunities.accountId })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.id, params.opportunityId),
          eq(opportunities.tenantId, tenantId),
          isNull(opportunities.deletedAt)
        )
      )
      .limit(1);
    if (!o) return 'Linked opportunity was not found in this workspace.';
    if (accountId != null && o.accountId !== accountId) return 'Linked opportunity belongs to a different account.';
  }

  if (params.userId != null) {
    const [u] = await exec
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)))
      .limit(1);
    if (!u) return 'Selected owner is not a member of this workspace.';
  }

  return null;
}
