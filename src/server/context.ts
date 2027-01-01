import type { Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, roles } from '../db/schema.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { syncFirebaseUser } from './workspace.ts';

export interface TenantContext {
  userId: number;
  uid: string;
  email: string;
  fullName: string;
  tenantId: number;
  organisationId: number | null;
  roleSlug: string;
  permissions: string[];
}

export async function resolveTenantContext(
  req: AuthRequest,
  res: Response
): Promise<TenantContext | null> {
  const fbUser = req.user!;
  const dbUser = await syncFirebaseUser({
    uid: fbUser.uid,
    email: fbUser.email ?? 'user@mymark.app',
    name: fbUser.name,
    picture: fbUser.picture,
  });

  if (dbUser.status !== 'active') {
    res.status(403).json({ error: 'This account is not active. Contact your workspace administrator.' });
    return null;
  }

  if (!dbUser.tenantId) {
    res.status(409).json({ error: 'Workspace onboarding required before accessing CRM data.' });
    return null;
  }

  let roleSlug = 'rep';
  let permissions: string[] = [];
  if (dbUser.roleId) {
    const [role] = await db.select().from(roles).where(eq(roles.id, dbUser.roleId)).limit(1);
    if (role) {
      roleSlug = role.slug;
      permissions = role.permissions;
    }
  }

  return {
    userId: dbUser.id,
    uid: dbUser.uid,
    email: dbUser.email,
    fullName: dbUser.fullName,
    tenantId: dbUser.tenantId,
    organisationId: dbUser.organisationId,
    roleSlug,
    permissions,
  };
}

export async function writeAuditLog(
  ctx: TenantContext,
  action: string,
  entityType: string,
  entityId: number | null,
  summary: string
) {
  try {
    await db.insert(auditLogs).values({
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      actorEmail: ctx.email,
      action,
      entityType,
      entityId,
      summary,
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}
