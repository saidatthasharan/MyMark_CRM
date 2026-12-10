/**
 * Release 2 — Customer 360 & Relationship Intelligence routes.
 * Contract: docs/api/customer-360.md. Every route: tenant-scoped, permission-checked,
 * archived accounts rejected, linked IDs validated.
 */
import type { Router } from 'express';
import { and, count, desc, eq, inArray, isNull, max } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  commitments,
  contactRelationships,
  contacts,
  customerMemories,
  interactions,
  opportunities,
  tasks,
  users,
} from '../db/schema.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { resolveTenantContext, writeAuditLog } from './context.ts';
import { requirePermission } from './permissions.ts';
import { findActiveAccount } from './recordGuards.ts';
import { buildTimelineEvents, filterTimeline, TIMELINE_KINDS, type TimelineKind } from './timeline.ts';
import { deriveCommitmentStatus } from './ledger.ts';

/** Safety cap on rows fetched per source for one account timeline. */
const PER_SOURCE_ROW_CAP = 500;

export const RELATIONSHIP_TYPES = ['reports_to', 'works_with', 'influences', 'sponsors', 'blocks'] as const;

const parseId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const timelineQuerySchema = z.object({
  types: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []))
    .pipe(z.array(z.enum(TIMELINE_KINDS))),
  contactId: z.coerce.number().int().positive().optional(),
  opportunityId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const createRelationshipSchema = z.object({
  fromContactId: z.number().int().positive(),
  toContactId: z.number().int().positive(),
  relationshipType: z.enum(RELATIONSHIP_TYPES),
  notes: z.string().trim().max(300).optional(),
});

const patchContactSchema = z
  .object({
    jobTitle: z.string().trim().max(80).nullable().optional(),
    department: z.string().trim().max(80).nullable().optional(),
    email: z.string().trim().email().nullable().optional().or(z.literal('')),
    phone: z.string().trim().max(40).nullable().optional(),
    relationshipRole: z
      .enum(['decision_maker', 'influencer', 'buyer', 'approver', 'champion', 'detractor', 'stakeholder'])
      .optional(),
    influenceLevel: z.enum(['high', 'medium', 'low']).optional(),
    sentiment: z.enum(['positive', 'neutral', 'cautious', 'negative']).optional(),
    relationshipStrength: z.enum(['strong', 'moderate', 'weak', 'unknown']).optional(),
    isPrimary: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

export function registerCustomer360Routes(router: Router) {
  // --------------------------------------------------------------------------
  // Unified timeline
  // --------------------------------------------------------------------------
  router.get('/accounts/:id/timeline', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'accounts:read')) return;

      const accountId = parseId(req.params['id']);
      const parsed = timelineQuerySchema.safeParse(req.query);
      if (!accountId || !parsed.success) {
        res.status(400).json({ error: 'Invalid timeline request.' });
        return;
      }
      const account = await findActiveAccount(ctx.tenantId, accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const t = ctx.tenantId;
      const [intRows, comRows, taskRows, oppRows, memRows, userRows] = await Promise.all([
        db
          .select()
          .from(interactions)
          .where(and(eq(interactions.tenantId, t), eq(interactions.accountId, accountId)))
          .orderBy(desc(interactions.occurredAt))
          .limit(PER_SOURCE_ROW_CAP),
        db
          .select()
          .from(commitments)
          .where(and(eq(commitments.tenantId, t), eq(commitments.accountId, accountId)))
          .orderBy(desc(commitments.createdAt))
          .limit(PER_SOURCE_ROW_CAP),
        db
          .select()
          .from(tasks)
          .where(and(eq(tasks.tenantId, t), eq(tasks.accountId, accountId)))
          .orderBy(desc(tasks.createdAt))
          .limit(PER_SOURCE_ROW_CAP),
        db
          .select()
          .from(opportunities)
          .where(
            and(eq(opportunities.tenantId, t), eq(opportunities.accountId, accountId), isNull(opportunities.deletedAt))
          )
          .limit(PER_SOURCE_ROW_CAP),
        db
          .select()
          .from(customerMemories)
          .where(and(eq(customerMemories.tenantId, t), eq(customerMemories.accountId, accountId)))
          .orderBy(desc(customerMemories.createdAt))
          .limit(PER_SOURCE_ROW_CAP),
        db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, t)),
      ]);

      const oppIds = oppRows.map((o) => o.id);
      const auditRows =
        oppIds.length === 0
          ? []
          : await db
              .select()
              .from(auditLogs)
              .where(
                and(
                  eq(auditLogs.tenantId, t),
                  eq(auditLogs.entityType, 'opportunity'),
                  eq(auditLogs.action, 'opportunity.updated'),
                  inArray(auditLogs.entityId, oppIds)
                )
              )
              .orderBy(desc(auditLogs.createdAt))
              .limit(PER_SOURCE_ROW_CAP);

      const events = buildTimelineEvents({
        interactions: intRows,
        commitments: comRows,
        tasks: taskRows,
        opportunities: oppRows,
        opportunityAudit: auditRows,
        memories: memRows,
        userNames: new Map(userRows.map((u) => [u.id, u.fullName])),
      });

      const result = filterTimeline(events, {
        kinds: parsed.data.types as TimelineKind[],
        contactId: parsed.data.contactId,
        opportunityId: parsed.data.opportunityId,
        q: parsed.data.q,
        limit: parsed.data.limit,
      });

      res.json({ accountId, ...result });
    } catch (error) {
      console.error('Timeline failed:', error);
      res.status(500).json({ error: 'Failed to load the customer timeline.' });
    }
  });

  // --------------------------------------------------------------------------
  // Stakeholders + relationship graph + engagement history
  // --------------------------------------------------------------------------
  router.get('/accounts/:id/stakeholders', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'accounts:read')) return;

      const accountId = parseId(req.params['id']);
      if (!accountId) {
        res.status(400).json({ error: 'Invalid account ID.' });
        return;
      }
      const account = await findActiveAccount(ctx.tenantId, accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const [contactRows, engagementRows, relRows] = await Promise.all([
        db
          .select()
          .from(contacts)
          .where(
            and(eq(contacts.tenantId, ctx.tenantId), eq(contacts.accountId, accountId), isNull(contacts.deletedAt))
          )
          .orderBy(desc(contacts.isPrimary), contacts.firstName),
        db
          .select({
            contactId: interactions.contactId,
            interactionCount: count(interactions.id),
            lastInteractionAt: max(interactions.occurredAt),
          })
          .from(interactions)
          .where(and(eq(interactions.tenantId, ctx.tenantId), eq(interactions.accountId, accountId)))
          .groupBy(interactions.contactId),
        db
          .select()
          .from(contactRelationships)
          .where(
            and(eq(contactRelationships.tenantId, ctx.tenantId), eq(contactRelationships.accountId, accountId))
          )
          .orderBy(contactRelationships.createdAt),
      ]);

      const engagement = new Map(
        engagementRows.filter((r) => r.contactId != null).map((r) => [r.contactId as number, r])
      );
      const activeIds = new Set(contactRows.map((c) => c.id));

      res.json({
        stakeholders: contactRows.map((c) => ({
          ...c,
          interactionCount: Number(engagement.get(c.id)?.interactionCount ?? 0),
          lastInteractionAt: engagement.get(c.id)?.lastInteractionAt ?? null,
        })),
        relationships: relRows.filter((r) => activeIds.has(r.fromContactId) && activeIds.has(r.toContactId)),
      });
    } catch (error) {
      console.error('Stakeholders failed:', error);
      res.status(500).json({ error: 'Failed to load stakeholders.' });
    }
  });

  router.post('/accounts/:id/relationships', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'contacts:write')) return;

      const accountId = parseId(req.params['id']);
      const parsed = createRelationshipSchema.safeParse(req.body);
      if (!accountId || !parsed.success) {
        res.status(400).json({ error: 'Invalid relationship.', details: parsed.success ? undefined : parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      if (d.fromContactId === d.toContactId) {
        res.status(400).json({ error: 'A stakeholder cannot have a relationship with themselves.' });
        return;
      }
      const account = await findActiveAccount(ctx.tenantId, accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const both = await db
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
        .from(contacts)
        .where(
          and(
            eq(contacts.tenantId, ctx.tenantId),
            eq(contacts.accountId, accountId),
            isNull(contacts.deletedAt),
            inArray(contacts.id, [d.fromContactId, d.toContactId])
          )
        );
      if (both.length !== 2) {
        res.status(400).json({ error: 'Both stakeholders must belong to this account.' });
        return;
      }

      let created;
      try {
        [created] = await db
          .insert(contactRelationships)
          .values({
            tenantId: ctx.tenantId,
            accountId,
            fromContactId: d.fromContactId,
            toContactId: d.toContactId,
            relationshipType: d.relationshipType,
            notes: d.notes || null,
            createdByUserId: ctx.userId,
          })
          .returning();
      } catch (err) {
        if (isUniqueViolation(err)) {
          res.status(409).json({ error: 'This relationship is already mapped.' });
          return;
        }
        throw err;
      }

      const nameOf = (id: number) => {
        const c = both.find((x) => x.id === id)!;
        return `${c.firstName} ${c.lastName}`;
      };
      await writeAuditLog(
        ctx,
        'relationship.created',
        'contact_relationship',
        created.id,
        `${nameOf(d.fromContactId)} ${d.relationshipType.replace('_', ' ')} ${nameOf(d.toContactId)} (${account.name}).`
      );
      res.status(201).json({ relationship: created });
    } catch (error) {
      console.error('Create relationship failed:', error);
      res.status(500).json({ error: 'Failed to save relationship.' });
    }
  });

  router.delete('/relationships/:id', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'contacts:write')) return;

      const id = parseId(req.params['id']);
      if (!id) {
        res.status(400).json({ error: 'Invalid relationship ID.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(contactRelationships)
        .where(and(eq(contactRelationships.id, id), eq(contactRelationships.tenantId, ctx.tenantId)))
        .limit(1);
      if (!existing || !(await findActiveAccount(ctx.tenantId, existing.accountId))) {
        res.status(404).json({ error: 'Relationship not found.' });
        return;
      }
      await db
        .delete(contactRelationships)
        .where(and(eq(contactRelationships.id, id), eq(contactRelationships.tenantId, ctx.tenantId)));
      await writeAuditLog(
        ctx,
        'relationship.deleted',
        'contact_relationship',
        id,
        `Removed ${existing.relationshipType} link between contacts #${existing.fromContactId} and #${existing.toContactId}.`
      );
      res.json({ success: true });
    } catch (error) {
      console.error('Delete relationship failed:', error);
      res.status(500).json({ error: 'Failed to remove relationship.' });
    }
  });

  // --------------------------------------------------------------------------
  // Contact (stakeholder) edit
  // --------------------------------------------------------------------------
  router.patch('/contacts/:id', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'contacts:write')) return;

      const id = parseId(req.params['id']);
      const parsed = patchContactSchema.safeParse(req.body);
      if (!id || !parsed.success) {
        res.status(400).json({ error: 'Invalid stakeholder update.', details: parsed.success ? undefined : parsed.error.flatten() });
        return;
      }
      const [existing] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, id), eq(contacts.tenantId, ctx.tenantId), isNull(contacts.deletedAt)))
        .limit(1);
      if (!existing || !(await findActiveAccount(ctx.tenantId, existing.accountId))) {
        res.status(404).json({ error: 'Stakeholder not found.' });
        return;
      }

      const patch = { ...parsed.data, email: parsed.data.email === '' ? null : parsed.data.email };
      const updated = await db.transaction(async (tx) => {
        if (patch.isPrimary === true) {
          await tx
            .update(contacts)
            .set({ isPrimary: false, updatedAt: new Date() })
            .where(and(eq(contacts.tenantId, ctx.tenantId), eq(contacts.accountId, existing.accountId)));
        }
        const [row] = await tx
          .update(contacts)
          .set({ ...patch, updatedAt: new Date() })
          .where(and(eq(contacts.id, id), eq(contacts.tenantId, ctx.tenantId)))
          .returning();
        return row;
      });

      await writeAuditLog(
        ctx,
        'contact.updated',
        'contact',
        id,
        `Updated ${updated.firstName} ${updated.lastName} (fields: ${Object.keys(parsed.data).join(', ') || 'none'}).`
      );
      res.json({ contact: updated });
    } catch (error) {
      console.error('Update contact failed:', error);
      res.status(500).json({ error: 'Failed to update stakeholder.' });
    }
  });

  // --------------------------------------------------------------------------
  // Workspace members (owner pickers)
  // --------------------------------------------------------------------------
  router.get('/users', async (req: AuthRequest, res) => {
    try {
      const ctx = await resolveTenantContext(req, res);
      if (!ctx) return;
      if (!requirePermission(ctx, res, 'accounts:read')) return;
      const rows = await db
        .select({ id: users.id, fullName: users.fullName, email: users.email, status: users.status })
        .from(users)
        .where(eq(users.tenantId, ctx.tenantId))
        .orderBy(users.fullName);
      res.json({ users: rows });
    } catch (error) {
      console.error('List users failed:', error);
      res.status(500).json({ error: 'Failed to load workspace members.' });
    }
  });
}

/** Adds derived status + owner name to commitment rows for the account 360 payload. */
export function decorateCommitments<T extends { status: string; dueDate: string; ownerUserId: number | null }>(
  rows: T[],
  userNames: Map<number, string>,
  todayIso: string
) {
  return rows.map((c) => ({
    ...c,
    status: deriveCommitmentStatus(c.status, c.dueDate, todayIso),
    ownerName: c.ownerUserId != null ? (userNames.get(c.ownerUserId) ?? null) : null,
  }));
}
