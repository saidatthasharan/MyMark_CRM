/**
 * R1.4 — Workspace invitations and team membership (Issue #3).
 * Contract: docs/api/workspace-invitations.md.
 *
 * Admin routes (members, list/create/revoke/resend invitations) need `workspace:manage` and follow the
 * role policy in invitations.ts. The invitee routes (preview/accept) only need a signed-in user, because
 * the invitee does not belong to the workspace yet; they are authorised by the secret token itself plus a
 * verified Firebase email that matches the invited address.
 */
import type { Response, Router } from 'express';
import { and, desc, eq, isNull, TransactionRollbackError } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { auditLogs, organisations, roles, tenants, users, workspaceInvitations } from '../db/schema.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { resolveTenantContext, type TenantContext } from './context.ts';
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
} from './invitations.ts';
import { requirePermission } from './permissions.ts';
import { syncFirebaseUser } from './workspace.ts';

const parseId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

function fail(res: Response, status: number, code: string, error: string) {
  res.status(status).json({ error, code });
}

// ----------------------------------------------------------------------------------------------
// Transactional audit for invitation create / revoke / resend.
// These changes must never happen without an audit record, so the audit row is inserted in the
// same transaction as the change. Unlike writeAuditLog() (which logs and swallows failures), a
// failed insert here throws, the whole transaction rolls back, and the API returns an error.
// ----------------------------------------------------------------------------------------------
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

class AuditWriteError extends Error {
  constructor(readonly cause: unknown) {
    super('Audit log write failed');
    this.name = 'AuditWriteError';
  }
}

async function insertAuditInTx(
  tx: Tx,
  ctx: TenantContext,
  action: 'invitation.created' | 'invitation.revoked' | 'invitation.resent',
  invitationId: number,
  summary: string
) {
  try {
    await tx.insert(auditLogs).values({
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      actorEmail: ctx.email,
      action,
      entityType: 'workspace_invitation',
      entityId: invitationId,
      summary, // never contains a token or token hash
    });
  } catch (err) {
    throw new AuditWriteError(err);
  }
}

function pgError(err: unknown): { code?: string; message?: string } {
  const e = err as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof e?.code === 'string') return { code: e.code, message: typeof e.message === 'string' ? e.message : undefined };
  if (e?.cause) return pgError(e.cause);
  return {};
}

/**
 * Logs a failure without query text, parameters or row details: Drizzle errors embed the full query and
 * its parameters (which can include token hashes), and PostgreSQL `detail` can echo key values.
 */
function logInvitationError(label: string, err: unknown) {
  const inner = err instanceof AuditWriteError ? err.cause : err;
  const { code, message } = pgError(inner);
  console.error(label, {
    kind: err instanceof AuditWriteError ? 'audit_write_failed' : (err as Error)?.name ?? 'Error',
    pgCode: code,
    pgMessage: message,
  });
}

function sendMutationError(res: Response, label: string, err: unknown, fallback: string) {
  logInvitationError(label, err);
  if (err instanceof AuditWriteError) {
    fail(res, 500, 'audit_write_failed', 'The change was not saved because it could not be recorded in the audit log. Please try again.');
    return;
  }
  res.status(500).json({ error: fallback });
}

const createInvitationSchema = z
  .object({
    email: z.string().trim().email().max(254),
    roleSlug: z.string().min(2).max(40),
  })
  .strict();

const tokenSchema = z.object({ token: z.string().max(100) }).strict();

type InvitationRow = typeof workspaceInvitations.$inferSelect;

async function listInvitations(tenantId: number) {
  const rows = await db
    .select({
      inv: workspaceInvitations,
      roleSlug: roles.slug,
      roleName: roles.name,
    })
    .from(workspaceInvitations)
    .innerJoin(roles, eq(roles.id, workspaceInvitations.roleId))
    .where(eq(workspaceInvitations.tenantId, tenantId))
    .orderBy(desc(workspaceInvitations.createdAt))
    .limit(200);
  const people = await db
    .select({ id: users.id, fullName: users.fullName })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const nameOf = new Map(people.map((p) => [p.id, p.fullName]));
  return rows.map((r) => toInvitationDto(r.inv, r.roleSlug, r.roleName, nameOf));
}

/** Never includes tokenHash. */
function toInvitationDto(inv: InvitationRow, roleSlug: string, roleName: string, nameOf: Map<number, string>) {
  return {
    id: inv.id,
    email: inv.email,
    roleSlug,
    roleName,
    status: invitationStatus(inv),
    expiresAt: inv.expiresAt,
    createdAt: inv.createdAt,
    lastSentAt: inv.lastSentAt,
    sendCount: inv.sendCount,
    invitedByName: inv.invitedByUserId ? (nameOf.get(inv.invitedByUserId) ?? null) : null,
    acceptedAt: inv.acceptedAt,
    acceptedByName: inv.acceptedByUserId ? (nameOf.get(inv.acceptedByUserId) ?? null) : null,
    revokedAt: inv.revokedAt,
  };
}

/** Loads an invitation in the caller's workspace and checks the caller may manage its role. */
async function loadManageableInvitation(ctx: TenantContext, res: Response, idParam: unknown) {
  const id = parseId(idParam);
  if (!id) {
    fail(res, 400, 'invalid_id', 'Invalid invitation ID.');
    return null;
  }
  const [row] = await db
    .select({ inv: workspaceInvitations, roleSlug: roles.slug, roleName: roles.name })
    .from(workspaceInvitations)
    .innerJoin(roles, eq(roles.id, workspaceInvitations.roleId))
    .where(and(eq(workspaceInvitations.id, id), eq(workspaceInvitations.tenantId, ctx.tenantId)))
    .limit(1);
  if (!row) {
    fail(res, 404, 'not_found', 'Invitation not found.');
    return null;
  }
  if (!canInviteRole(ctx.roleSlug, row.roleSlug)) {
    fail(res, 403, 'role_not_allowed', `Your role cannot manage invitations for the ${row.roleName} role.`);
    return null;
  }
  return row;
}

/** Shared token lookup for preview/accept. Returns null after writing an error response. */
async function findInvitationByToken(res: Response, body: unknown) {
  const parsed = tokenSchema.safeParse(body);
  if (!parsed.success || !looksLikeInvitationToken(parsed.data.token)) {
    fail(res, 404, 'invalid_token', 'This invitation link is not valid.');
    return null;
  }
  const [row] = await db
    .select({
      inv: workspaceInvitations,
      roleSlug: roles.slug,
      roleName: roles.name,
      workspaceName: tenants.name,
    })
    .from(workspaceInvitations)
    .innerJoin(roles, eq(roles.id, workspaceInvitations.roleId))
    .innerJoin(tenants, eq(tenants.id, workspaceInvitations.tenantId))
    .where(eq(workspaceInvitations.tokenHash, hashInvitationToken(parsed.data.token)))
    .limit(1);
  if (!row) {
    // Unknown, superseded by "resend", or never existed: indistinguishable on purpose.
    fail(res, 404, 'invalid_token', 'This invitation link is not valid. Ask your administrator for a new one.');
    return null;
  }
  return row;
}

function statusError(res: Response, status: ReturnType<typeof invitationStatus>) {
  if (status === 'accepted') fail(res, 410, 'already_used', 'This invitation has already been used.');
  else if (status === 'revoked') fail(res, 410, 'revoked', 'This invitation was withdrawn by an administrator.');
  else if (status === 'expired') fail(res, 410, 'expired', 'This invitation has expired. Ask your administrator to resend it.');
}

export function registerInvitationRoutes(router: Router) {
  // ------------------------------------------------------------------ members
  router.get('/workspace/members', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'workspace:manage')) return;
      const rows = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
          status: users.status,
          lastLoginAt: users.lastLoginAt,
          joinedAt: users.createdAt,
          roleSlug: roles.slug,
          roleName: roles.name,
        })
        .from(users)
        .leftJoin(roles, and(eq(roles.id, users.roleId), eq(roles.tenantId, ctx.tenantId)))
        .where(eq(users.tenantId, ctx.tenantId))
        .orderBy(users.fullName);
      res.json({
        members: rows.map((m) => ({ ...m, isYou: m.id === ctx.userId })),
        invitableRoles: invitableRoles(ctx.roleSlug),
      });
    } catch (error) {
      console.error('List members failed:', error);
      res.status(500).json({ error: 'Failed to load workspace members.' });
    }
  });

  // -------------------------------------------------------------- invitations
  router.get('/workspace/invitations', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'workspace:manage')) return;
      res.json({ invitations: await listInvitations(ctx.tenantId), invitableRoles: invitableRoles(ctx.roleSlug) });
    } catch (error) {
      console.error('List invitations failed:', error);
      res.status(500).json({ error: 'Failed to load invitations.' });
    }
  });

  router.post('/workspace/invitations', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'workspace:manage')) return;

      const parsed = createInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        fail(res, 400, 'invalid_payload', 'Enter a valid email address and choose a role.');
        return;
      }
      const email = normaliseEmail(parsed.data.email);
      const roleSlug = parsed.data.roleSlug;
      if (!canInviteRole(ctx.roleSlug, roleSlug)) {
        fail(res, 403, 'role_not_allowed', 'Your role cannot invite people with that role.');
        return;
      }
      const [role] = await db
        .select()
        .from(roles)
        .where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.slug, roleSlug), eq(roles.isSystem, true)))
        .limit(1);
      if (!role) {
        fail(res, 400, 'unknown_role', 'That role does not exist in this workspace.');
        return;
      }

      const members = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.tenantId, ctx.tenantId));
      if (members.some((m) => normaliseEmail(m.email) === email)) {
        fail(res, 409, 'already_member', 'This person is already a member of the workspace.');
        return;
      }

      const token = generateInvitationToken();
      const now = new Date();
      const outcome = await db.transaction(async (tx) => {
        const [open] = await tx
          .select()
          .from(workspaceInvitations)
          .where(
            and(
              eq(workspaceInvitations.tenantId, ctx.tenantId),
              eq(workspaceInvitations.email, email),
              isNull(workspaceInvitations.acceptedAt),
              isNull(workspaceInvitations.revokedAt)
            )
          )
          .for('update')
          .limit(1);
        if (open && invitationStatus(open, now) === 'pending') return { duplicate: open.id };
        if (open) {
          // An expired invitation for the same email is superseded (closed) by the new one.
          await tx
            .update(workspaceInvitations)
            .set({ revokedAt: now, revokedByUserId: ctx.userId })
            .where(eq(workspaceInvitations.id, open.id));
        }
        const [created] = await tx
          .insert(workspaceInvitations)
          .values({
            tenantId: ctx.tenantId,
            email,
            roleId: role.id,
            tokenHash: hashInvitationToken(token),
            expiresAt: invitationExpiry(now),
            invitedByUserId: ctx.userId,
            lastSentAt: now,
          })
          .returning();
        await insertAuditInTx(tx, ctx, 'invitation.created', created.id, `Invited ${email} as ${role.name}.`);
        return { created };
      });

      if ('duplicate' in outcome) {
        res.status(409).json({
          error: 'A pending invitation already exists for this email. Resend it to get a new link.',
          code: 'duplicate_pending',
          invitationId: outcome.duplicate,
        });
        return;
      }

      res.status(201).json({
        invitation: toInvitationDto(outcome.created, role.slug, role.name, new Map([[ctx.userId, ctx.fullName]])),
        token, // shown once so the UI can build a copyable link; only its hash is stored
      });
    } catch (error) {
      if ((error as { code?: string; cause?: { code?: string } })?.cause?.code === '23505' ||
          (error as { code?: string })?.code === '23505') {
        fail(res, 409, 'duplicate_pending', 'A pending invitation already exists for this email.');
        return;
      }
      sendMutationError(res, 'Create invitation failed:', error, 'Failed to create invitation.');
    }
  });

  router.post('/workspace/invitations/:id/revoke', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'workspace:manage')) return;
      const row = await loadManageableInvitation(ctx, res, req.params['id']);
      if (!row) return;
      const status = invitationStatus(row.inv);
      if (status === 'accepted' || status === 'revoked') {
        fail(res, 409, `already_${status}`, `This invitation is already ${status}.`);
        return;
      }
      const updated = await db.transaction(async (tx) => {
        const [row2] = await tx
          .update(workspaceInvitations)
          .set({ revokedAt: new Date(), revokedByUserId: ctx.userId })
          .where(
            and(
              eq(workspaceInvitations.id, row.inv.id),
              isNull(workspaceInvitations.acceptedAt),
              isNull(workspaceInvitations.revokedAt)
            )
          )
          .returning();
        if (!row2) return null;
        await insertAuditInTx(tx, ctx, 'invitation.revoked', row2.id, `Revoked invitation for ${row2.email}.`);
        return row2;
      });
      if (!updated) {
        fail(res, 409, 'state_changed', 'This invitation was just accepted or revoked. Refresh and try again.');
        return;
      }
      res.json({ invitation: toInvitationDto(updated, row.roleSlug, row.roleName, new Map()) });
    } catch (error) {
      sendMutationError(res, 'Revoke invitation failed:', error, 'Failed to revoke invitation.');
    }
  });

  router.post('/workspace/invitations/:id/resend', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'workspace:manage')) return;
      const row = await loadManageableInvitation(ctx, res, req.params['id']);
      if (!row) return;
      const status = invitationStatus(row.inv);
      if (status === 'accepted' || status === 'revoked') {
        fail(res, 409, `already_${status}`, `This invitation is ${status} and cannot be resent. Create a new invitation instead.`);
        return;
      }
      // A fresh token replaces the old hash, so the previous link stops working immediately.
      const token = generateInvitationToken();
      const now = new Date();
      const updated = await db.transaction(async (tx) => {
        const [row2] = await tx
          .update(workspaceInvitations)
          .set({
            tokenHash: hashInvitationToken(token),
            expiresAt: invitationExpiry(now),
            lastSentAt: now,
            sendCount: row.inv.sendCount + 1,
          })
          .where(
            and(
              eq(workspaceInvitations.id, row.inv.id),
              isNull(workspaceInvitations.acceptedAt),
              isNull(workspaceInvitations.revokedAt)
            )
          )
          .returning();
        if (!row2) return null;
        await insertAuditInTx(
          tx,
          ctx,
          'invitation.resent',
          row2.id,
          `Re-issued invitation link for ${row2.email}; the previous link no longer works.`
        );
        return row2;
      });
      if (!updated) {
        fail(res, 409, 'state_changed', 'This invitation was just accepted or revoked. Refresh and try again.');
        return;
      }
      res.json({ invitation: toInvitationDto(updated, row.roleSlug, row.roleName, new Map()), token });
    } catch (error) {
      sendMutationError(res, 'Resend invitation failed:', error, 'Failed to resend invitation.');
    }
  });

  // -------------------------------------------------- invitee: preview/accept
  router.post('/invitations/preview', async (req: AuthRequest, res) => {
    try {
      const row = await findInvitationByToken(res, req.body);
      if (!row) return;
      res.json({
        workspaceName: row.workspaceName,
        roleName: row.roleName,
        invitedEmailHint: maskEmail(row.inv.email),
        expiresAt: row.inv.expiresAt,
        status: invitationStatus(row.inv),
      });
    } catch (error) {
      console.error('Preview invitation failed:', error);
      res.status(500).json({ error: 'Failed to load invitation.' });
    }
  });

  router.post('/invitations/accept', async (req: AuthRequest, res) => {
    try {
      const fbUser = req.user!;
      const row = await findInvitationByToken(res, req.body);
      if (!row) return;
      const status = invitationStatus(row.inv);
      if (status !== 'pending') {
        statusError(res, status);
        return;
      }
      if (fbUser.email_verified !== true || !fbUser.email) {
        fail(res, 403, 'email_unverified', 'Verify your email address with your sign-in provider before accepting.');
        return;
      }
      if (normaliseEmail(fbUser.email) !== row.inv.email) {
        fail(
          res,
          403,
          'email_mismatch',
          `This invitation was sent to ${maskEmail(row.inv.email)}. Sign in with that address to accept it.`
        );
        return;
      }

      const dbUser = await syncFirebaseUser({
        uid: fbUser.uid,
        email: fbUser.email,
        name: fbUser.name,
        picture: fbUser.picture,
      });
      if (dbUser.tenantId === row.inv.tenantId) {
        fail(res, 409, 'already_member', 'You are already a member of this workspace.');
        return;
      }
      if (dbUser.tenantId) {
        fail(
          res,
          409,
          'member_of_other_workspace',
          'Your account already belongs to another workspace. Moving between workspaces is not supported yet; ask your administrator to invite a different email address.'
        );
        return;
      }

      const [org] = await db
        .select({ id: organisations.id })
        .from(organisations)
        .where(eq(organisations.tenantId, row.inv.tenantId))
        .orderBy(organisations.id)
        .limit(1);

      const now = new Date();
      const result = await db.transaction(async (tx) => {
        // Single use: only one request can flip accepted_at from NULL, even if two arrive together.
        const [claimed] = await tx
          .update(workspaceInvitations)
          .set({ acceptedAt: now, acceptedByUserId: dbUser.id })
          .where(
            and(
              eq(workspaceInvitations.id, row.inv.id),
              eq(workspaceInvitations.tokenHash, row.inv.tokenHash),
              isNull(workspaceInvitations.acceptedAt),
              isNull(workspaceInvitations.revokedAt)
            )
          )
          .returning();
        if (!claimed || claimed.expiresAt.getTime() <= now.getTime()) {
          tx.rollback();
        }
        // Never move someone who joined another workspace in the meantime.
        const [joined] = await tx
          .update(users)
          .set({ tenantId: row.inv.tenantId, organisationId: org?.id ?? null, roleId: row.inv.roleId, teamId: null })
          .where(and(eq(users.id, dbUser.id), isNull(users.tenantId)))
          .returning();
        if (!joined) tx.rollback();
        await tx.insert(auditLogs).values({
          tenantId: row.inv.tenantId,
          actorUserId: dbUser.id,
          actorEmail: dbUser.email,
          action: 'invitation.accepted',
          entityType: 'workspace_invitation',
          entityId: row.inv.id,
          summary: `${dbUser.fullName} (${row.inv.email}) joined as ${row.roleName}.`,
        });
        return joined;
      }).catch((err: unknown) => {
        if (err instanceof TransactionRollbackError) return null;
        throw err;
      });

      if (!result) {
        fail(res, 409, 'state_changed', 'This invitation can no longer be accepted. Refresh and try again.');
        return;
      }
      res.json({ joined: true, workspaceName: row.workspaceName, roleName: row.roleName });
    } catch (error) {
      console.error('Accept invitation failed:', error);
      res.status(500).json({ error: 'Failed to accept invitation.' });
    }
  });
}
