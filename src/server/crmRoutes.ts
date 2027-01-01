import { Router, type Response } from 'express';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  accounts,
  aiExecutionLogs,
  auditLogs,
  commitments,
  contacts,
  customerMemories,
  entitlements,
  externalRecordMappings,
  integrations,
  interactions,
  leads,
  opportunities,
  organisations,
  roles,
  subscriptions,
  tasks,
  teams,
  tenants,
  users,
  workflows,
} from '../db/schema.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { provisionTenantWorkspace, syncFirebaseUser } from './workspace.ts';
import { requirePermission } from './permissions.ts';
import { resolveTenantContext, writeAuditLog, type TenantContext } from './context.ts';
import { decorateCommitments, registerCustomer360Routes } from './customer360.ts';
import { registerInvitationRoutes } from './invitationRoutes.ts';
import { registerErpRoutes } from './erp/erpRoutes.ts';
import { findActiveAccount, validateLinkedRecords } from './recordGuards.ts';
import {
  deriveCommitmentStatus,
  isOutstandingCommitment,
  validateCommitmentTransition,
} from './ledger.ts';
import {
  extractInteractionIntelligence,
  generateExecutiveBriefing,
  runCopilotQuery,
  type TenantAiContext,
} from './ai.ts';

export const crmRouter = Router();
crmRouter.use(requireAuth);
registerCustomer360Routes(crmRouter);
registerInvitationRoutes(crmRouter);
registerErpRoutes(crmRouter);

function isSafeHttpUrl(url: string | undefined | null): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function buildTenantAiContext(ctx: TenantContext): Promise<TenantAiContext> {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, ctx.tenantId)).limit(1);
  const accRows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.tenantId, ctx.tenantId), isNull(accounts.deletedAt)))
    .orderBy(desc(accounts.updatedAt))
    .limit(40);

  const accMap = new Map(accRows.map((a) => [a.id, a.name]));

  const [oppRows, comRows, leadRows, taskRows, intRows] = await Promise.all([
    db
      .select()
      .from(opportunities)
      .where(and(eq(opportunities.tenantId, ctx.tenantId), isNull(opportunities.deletedAt)))
      .orderBy(desc(opportunities.updatedAt))
      .limit(40),
    db
      .select()
      .from(commitments)
      .where(eq(commitments.tenantId, ctx.tenantId))
      .orderBy(commitments.dueDate)
      .limit(40),
    db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, ctx.tenantId), isNull(leads.deletedAt)))
      .orderBy(desc(leads.fitScore))
      .limit(30),
    db
      .select()
      .from(tasks)
      .where(eq(tasks.tenantId, ctx.tenantId))
      .orderBy(tasks.dueDate)
      .limit(30),
    db
      .select()
      .from(interactions)
      .where(eq(interactions.tenantId, ctx.tenantId))
      .orderBy(desc(interactions.occurredAt))
      .limit(25),
  ]);

  return {
    tenantName: tenant?.name ?? 'MyMark Workspace',
    currency: tenant?.currency ?? 'INR',
    todayIso: new Date().toISOString().slice(0, 10),
    accounts: accRows.map((a) => ({
      id: a.id,
      name: a.name,
      status: a.status,
      healthScore: a.healthScore,
      industry: a.industry,
      city: a.city,
      lastInteractionAt: a.lastInteractionAt?.toISOString() ?? null,
    })),
    opportunities: oppRows.map((o) => ({
      id: o.id,
      accountId: o.accountId,
      accountName: accMap.get(o.accountId) ?? 'Account',
      name: o.name,
      stage: o.stage,
      amount: o.amount,
      probability: o.probability,
      riskLevel: o.riskLevel,
      riskReason: o.riskReason,
      expectedCloseDate: o.expectedCloseDate,
    })),
    commitments: comRows.map((c) => ({
      id: c.id,
      accountId: c.accountId,
      accountName: accMap.get(c.accountId) ?? 'Account',
      title: c.title,
      promisedBy: c.promisedBy,
      dueDate: c.dueDate,
      status: c.status,
      sourceQuote: c.sourceQuote,
    })),
    leads: leadRows.map((l) => ({
      id: l.id,
      fullName: `${l.firstName} ${l.lastName}`.trim(),
      companyName: l.companyName,
      status: l.status,
      fitScore: l.fitScore,
      buyingIntent: l.buyingIntent,
      requirements: l.requirements,
    })),
    tasks: taskRows.map((t) => ({
      id: t.id,
      title: t.title,
      priority: t.priority,
      status: t.status,
      dueDate: t.dueDate,
      accountId: t.accountId,
    })),
    interactions: intRows.map((i) => ({
      id: i.id,
      accountId: i.accountId,
      accountName: accMap.get(i.accountId) ?? 'Account',
      channel: i.channel,
      subject: i.subject,
      sentiment: i.sentiment,
      originalLanguage: i.originalLanguage,
      extractedSummary: i.extractedSummary,
      occurredAt: i.occurredAt.toISOString(),
    })),
  };
}

// ============================================================================
// BOOTSTRAP & ONBOARDING
// ============================================================================

crmRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    const fbUser = req.user!;
    const dbUser = await syncFirebaseUser({
      uid: fbUser.uid,
      email: fbUser.email ?? 'user@mymark.app',
      name: fbUser.name,
      picture: fbUser.picture,
    });

    if (!dbUser.tenantId) {
      res.json({
        needsOnboarding: true,
        user: {
          id: dbUser.id,
          uid: dbUser.uid,
          email: dbUser.email,
          fullName: dbUser.fullName,
          avatarUrl: dbUser.avatarUrl,
          roleName: 'Workspace Owner',
          roleSlug: 'owner',
          permissions: [],
        },
        tenant: null,
        organisation: null,
        subscription: null,
        entitlements: [],
      });
      return;
    }

    const [[tenant], [org], [sub], entRows, [role]] = await Promise.all([
      db.select().from(tenants).where(eq(tenants.id, dbUser.tenantId)).limit(1),
      db
        .select()
        .from(organisations)
        .where(eq(organisations.tenantId, dbUser.tenantId))
        .limit(1),
      db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, dbUser.tenantId))
        .limit(1),
      db.select().from(entitlements).where(eq(entitlements.tenantId, dbUser.tenantId)),
      dbUser.roleId
        ? db.select().from(roles).where(eq(roles.id, dbUser.roleId)).limit(1)
        : Promise.resolve([]),
    ]);

    res.json({
      needsOnboarding: false,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        avatarUrl: dbUser.avatarUrl,
        roleName: role?.name ?? 'Member',
        roleSlug: role?.slug ?? 'rep',
        permissions: role?.permissions ?? [],
      },
      tenant: tenant ?? null,
      organisation: org ?? null,
      subscription: sub ?? null,
      entitlements: entRows,
    });
  } catch (error) {
    console.error('Bootstrap failed:', error);
    res.status(500).json({ error: 'Unable to load workspace profile.' });
  }
});

const onboardingSchema = z.object({
  organisationName: z.string().min(2).max(100),
  industry: z.string().min(2).max(80).default('Technology & Services'),
  commercialMode: z.enum(['standalone', 'ecosystem']).default('standalone'),
  uxMode: z.enum(['smb', 'enterprise']).default('smb'),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP', 'AED']).default('INR'),
  seedSampleData: z.boolean().default(true),
});

crmRouter.post('/onboarding', async (req: AuthRequest, res) => {
  try {
    const parsed = onboardingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid onboarding fields.', details: parsed.error.flatten() });
      return;
    }

    const fbUser = req.user!;
    const dbUser = await syncFirebaseUser({
      uid: fbUser.uid,
      email: fbUser.email ?? 'user@mymark.app',
      name: fbUser.name,
      picture: fbUser.picture,
    });

    if (dbUser.tenantId) {
      res.status(409).json({ error: 'Workspace is already provisioned for this account.' });
      return;
    }

    const tenant = await provisionTenantWorkspace({
      userId: dbUser.id,
      userEmail: dbUser.email,
      userName: dbUser.fullName,
      ...parsed.data,
    });

    res.status(201).json({ tenant });
  } catch (error) {
    console.error('Onboarding error:', error);
    res.status(500).json({ error: 'Could not provision workspace.' });
  }
});

const workspacePatchSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  uxMode: z.enum(['smb', 'enterprise']).optional(),
  commercialMode: z.enum(['standalone', 'ecosystem']).optional(),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP', 'AED']).optional(),
});

crmRouter.patch('/workspace', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'workspace:manage')) return;

    const parsed = workspacePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid workspace settings.' });
      return;
    }

    const [updated] = await db
      .update(tenants)
      .set({
        ...parsed.data,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, ctx.tenantId))
      .returning();

    if (parsed.data.commercialMode) {
      const isEco = parsed.data.commercialMode === 'ecosystem';
      await db
        .update(subscriptions)
        .set({
          commercialMode: parsed.data.commercialMode,
          planCode: isEco ? 'mymark_suite_enterprise' : 'crm_standalone_pro',
          planName: isEco ? 'MyMark Ecosystem CRM Suite' : 'MyMark CRM Standalone Pro',
        })
        .where(eq(subscriptions.tenantId, ctx.tenantId));

      await db
        .update(entitlements)
        .set({ enabled: isEco, limitValue: isEco ? 5 : 0, updatedAt: new Date() })
        .where(
          and(
            eq(entitlements.tenantId, ctx.tenantId),
            eq(entitlements.featureKey, 'ecosystem_connectors')
          )
        );
    }

    if (parsed.data.uxMode) {
      await db
        .update(entitlements)
        .set({ enabled: parsed.data.uxMode === 'enterprise', updatedAt: new Date() })
        .where(
          and(
            eq(entitlements.tenantId, ctx.tenantId),
            eq(entitlements.featureKey, 'enterprise_governance')
          )
        );
    }

    await writeAuditLog(
      ctx,
      'workspace.updated',
      'tenant',
      ctx.tenantId,
      `Updated workspace configuration (${JSON.stringify(parsed.data)}).`
    );

    res.json({ tenant: updated });
  } catch (error) {
    console.error('Workspace update error:', error);
    res.status(500).json({ error: 'Failed to update workspace settings.' });
  }
});

// ============================================================================
// EXECUTIVE COMMAND CENTRE DASHBOARD
// ============================================================================

crmRouter.get('/dashboard', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const today = new Date().toISOString().slice(0, 10);

    const [accRows, leadRows, oppRows, comRows, taskRows, intRows] = await Promise.all([
      db
        .select()
        .from(accounts)
        .where(and(eq(accounts.tenantId, ctx.tenantId), isNull(accounts.deletedAt))),
      db
        .select()
        .from(leads)
        .where(and(eq(leads.tenantId, ctx.tenantId), isNull(leads.deletedAt))),
      db
        .select()
        .from(opportunities)
        .where(and(eq(opportunities.tenantId, ctx.tenantId), isNull(opportunities.deletedAt))),
      db
        .select()
        .from(commitments)
        .where(eq(commitments.tenantId, ctx.tenantId))
        .orderBy(commitments.dueDate),
      db
        .select()
        .from(tasks)
        .where(eq(tasks.tenantId, ctx.tenantId))
        .orderBy(tasks.dueDate),
      db
        .select()
        .from(interactions)
        .where(eq(interactions.tenantId, ctx.tenantId))
        .orderBy(desc(interactions.occurredAt))
        .limit(8),
    ]);

    const accMap = new Map(accRows.map((a) => [a.id, a.name]));

    const openOpps = oppRows.filter((o) => o.status === 'open');
    const wonOpps = oppRows.filter((o) => o.status === 'won');
    const pipelineValue = openOpps.reduce((sum, o) => sum + Number(o.amount || 0), 0);
    const wonRevenue = wonOpps.reduce((sum, o) => sum + Number(o.amount || 0), 0);

    const openTasks = taskRows.filter((t) => t.status !== 'done');
    const overdueTasks = openTasks.filter((t) => t.dueDate < today);
    const followUpsDue = openTasks.filter((t) => t.dueDate <= today);

    // Proposed (AI-extracted, unreviewed) and cancelled commitments are not counted as work.
    const activeAccountIds = new Set(accRows.map((a) => a.id));
    const liveCommitments = comRows.filter((c) => activeAccountIds.has(c.accountId));
    const openCommitments = liveCommitments.filter((c) => isOutstandingCommitment(c.status));
    const overdueCommitments = openCommitments.filter(
      (c) => deriveCommitmentStatus(c.status, c.dueDate, today) === 'overdue'
    );
    const proposedCommitments = liveCommitments.filter((c) => c.status === 'proposed');
    const completedCommitments = liveCommitments.filter((c) => c.status === 'completed');
    const ratedCommitments = openCommitments.length + completedCommitments.length;
    const commitmentCompletionRate =
      ratedCommitments > 0 ? Math.round((completedCommitments.length / ratedCommitments) * 100) : 100;

    const avgHealthScore =
      accRows.length > 0
        ? Math.round(accRows.reduce((s, a) => s + a.healthScore, 0) / accRows.length)
        : 0;

    const stages = ['discovery', 'qualification', 'proposal', 'negotiation', 'closed_won'];
    const pipelineByStage = stages.map((stage) => {
      const matched = oppRows.filter((o) => o.stage === stage);
      return {
        stage,
        count: matched.length,
        value: matched.reduce((s, o) => s + Number(o.amount || 0), 0),
      };
    });

    res.json({
      metrics: {
        totalAccounts: accRows.length,
        activeCustomers: accRows.filter((a) => a.status === 'active').length,
        atRiskAccounts: accRows.filter((a) => a.status === 'at_risk' || a.healthScore < 60).length,
        newLeads: leadRows.filter((l) => l.status === 'new').length,
        qualifiedLeads: leadRows.filter((l) => l.status === 'qualified').length,
        activeOpportunities: openOpps.length,
        pipelineValue,
        wonRevenue,
        followUpsDue: followUpsDue.length,
        overdueTasks: overdueTasks.length,
        openCommitments: openCommitments.length,
        overdueCommitments: overdueCommitments.length,
        proposedCommitments: proposedCommitments.length,
        commitmentCompletionRate,
        avgHealthScore,
      },
      atRiskAccountsList: accRows
        .filter((a) => a.status === 'at_risk' || a.healthScore < 65)
        .sort((a, b) => a.healthScore - b.healthScore)
        .slice(0, 5),
      urgentCommitments: openCommitments.slice(0, 6).map((c) => ({
        ...c,
        status: deriveCommitmentStatus(c.status, c.dueDate, today),
        accountName: accMap.get(c.accountId) ?? 'Account',
      })),
      upcomingTasks: openTasks.slice(0, 6).map((t) => ({
        ...t,
        accountName: t.accountId ? (accMap.get(t.accountId) ?? null) : null,
      })),
      pipelineByStage,
      recentInteractions: intRows.map((i) => ({
        ...i,
        accountName: accMap.get(i.accountId) ?? 'Account',
      })),
    });
  } catch (error) {
    console.error('Dashboard fetch failed:', error);
    res.status(500).json({ error: 'Failed to load dashboard summary.' });
  }
});

// ============================================================================
// AI EXECUTIVE BRIEFING & COPILOT (TENANT-SCOPED)
// ============================================================================

crmRouter.get('/ai/briefing', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const aiContext = await buildTenantAiContext(ctx);
    const { result, model, status, latencyMs } = await generateExecutiveBriefing(aiContext);

    await db.insert(aiExecutionLogs).values({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      feature: 'executive_briefing',
      model,
      status,
      latencyMs,
    });

    await db
      .update(entitlements)
      .set({ usedValue: sql`${entitlements.usedValue} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(entitlements.tenantId, ctx.tenantId),
          eq(entitlements.featureKey, 'ai_queries_monthly')
        )
      );

    res.json(result);
  } catch (error) {
    console.error('AI briefing route failed:', error);
    res.status(500).json({ error: 'Unable to generate daily priorities briefing.' });
  }
});

const copilotSchema = z.object({
  query: z.string().min(2).max(800),
});

crmRouter.post('/ai/copilot', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const parsed = copilotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid question for the Copilot.' });
      return;
    }

    const aiContext = await buildTenantAiContext(ctx);
    const { result, model, status, latencyMs } = await runCopilotQuery(
      parsed.data.query,
      aiContext
    );

    await db.insert(aiExecutionLogs).values({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      feature: 'copilot_query',
      model,
      status,
      latencyMs,
    });

    await db
      .update(entitlements)
      .set({ usedValue: sql`${entitlements.usedValue} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(entitlements.tenantId, ctx.tenantId),
          eq(entitlements.featureKey, 'ai_queries_monthly')
        )
      );

    res.json(result);
  } catch (error) {
    console.error('Copilot route failed:', error);
    res.status(500).json({ error: 'AI Copilot is temporarily unavailable.' });
  }
});

// ============================================================================
// GLOBAL FAST SEARCH (⌘K)
// ============================================================================

crmRouter.get('/search', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const q = String(req.query['q'] ?? '').trim();
    if (!q) {
      res.json({ accounts: [], contacts: [], leads: [], opportunities: [], commitments: [] });
      return;
    }

    const pattern = `%${q}%`;

    const [accRows, conRows, leadRows, oppRows, comRows] = await Promise.all([
      db
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.tenantId, ctx.tenantId),
            isNull(accounts.deletedAt),
            or(
              ilike(accounts.name, pattern),
              ilike(accounts.industry, pattern),
              ilike(accounts.city, pattern)
            )
          )
        )
        .limit(6),
      db
        .select()
        .from(contacts)
        .where(
          and(
            eq(contacts.tenantId, ctx.tenantId),
            isNull(contacts.deletedAt),
            or(
              ilike(contacts.firstName, pattern),
              ilike(contacts.lastName, pattern),
              ilike(contacts.email, pattern)
            )
          )
        )
        .limit(6),
      db
        .select()
        .from(leads)
        .where(
          and(
            eq(leads.tenantId, ctx.tenantId),
            isNull(leads.deletedAt),
            or(
              ilike(leads.companyName, pattern),
              ilike(leads.firstName, pattern),
              ilike(leads.lastName, pattern)
            )
          )
        )
        .limit(6),
      db
        .select()
        .from(opportunities)
        .where(
          and(
            eq(opportunities.tenantId, ctx.tenantId),
            isNull(opportunities.deletedAt),
            ilike(opportunities.name, pattern)
          )
        )
        .limit(6),
      db
        .select()
        .from(commitments)
        .where(and(eq(commitments.tenantId, ctx.tenantId), ilike(commitments.title, pattern)))
        .limit(6),
    ]);

    res.json({
      accounts: accRows,
      contacts: conRows,
      leads: leadRows,
      opportunities: oppRows,
      commitments: comRows,
    });
  } catch (error) {
    console.error('Search failed:', error);
    res.status(500).json({ error: 'Search failed.' });
  }
});

// ============================================================================
// ACCOUNTS & CUSTOMER 360
// ============================================================================

crmRouter.get('/accounts', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const [accRows, oppRows, comRows, conRows] = await Promise.all([
      db
        .select()
        .from(accounts)
        .where(and(eq(accounts.tenantId, ctx.tenantId), isNull(accounts.deletedAt)))
        .orderBy(desc(accounts.updatedAt)),
      db
        .select()
        .from(opportunities)
        .where(and(eq(opportunities.tenantId, ctx.tenantId), isNull(opportunities.deletedAt))),
      db.select().from(commitments).where(eq(commitments.tenantId, ctx.tenantId)),
      db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, ctx.tenantId), isNull(contacts.deletedAt))),
    ]);

    const enriched = accRows.map((a) => {
      const openOpps = oppRows.filter((o) => o.accountId === a.id && o.status === 'open');
      const openComs = comRows.filter((c) => c.accountId === a.id && isOutstandingCommitment(c.status));
      const countContacts = conRows.filter((c) => c.accountId === a.id).length;
      return {
        ...a,
        openOpportunityValue: openOpps.reduce((s, o) => s + Number(o.amount || 0), 0),
        openOpportunitiesCount: openOpps.length,
        openCommitmentsCount: openComs.length,
        contactsCount: countContacts,
      };
    });

    res.json({ accounts: enriched });
  } catch (error) {
    console.error('List accounts failed:', error);
    res.status(500).json({ error: 'Failed to load accounts.' });
  }
});

const createAccountSchema = z.object({
  name: z.string().min(2).max(120),
  accountType: z.enum(['company', 'individual']).default('company'),
  industry: z.string().max(80).optional(),
  website: z.string().max(200).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().email().optional().or(z.literal('')),
  city: z.string().max(80).optional(),
  country: z.string().max(80).default('India'),
  territory: z.string().max(80).default('India — National'),
  preferredLanguage: z.string().max(20).default('en'),
  status: z.enum(['active', 'prospect', 'at_risk', 'churned']).default('prospect'),
  healthScore: z.number().int().min(0).max(100).default(78),
  annualRevenue: z.string().optional(),
  employeeCount: z.number().int().nonnegative().optional(),
});

crmRouter.post('/accounts', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:write')) return;

    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid account fields.', details: parsed.error.flatten() });
      return;
    }

    if (parsed.data.website && !isSafeHttpUrl(parsed.data.website)) {
      res.status(400).json({ error: 'Website must be a valid public http(s) URL.' });
      return;
    }

    // Duplicate detection warning check (same name within tenant)
    const [existing] = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, ctx.tenantId),
          isNull(accounts.deletedAt),
          ilike(accounts.name, parsed.data.name.trim())
        )
      )
      .limit(1);

    if (existing) {
      res.status(409).json({
        error: `An account named "${existing.name}" already exists in this workspace.`,
        existingAccountId: existing.id,
      });
      return;
    }

    const [created] = await db
      .insert(accounts)
      .values({
        tenantId: ctx.tenantId,
        organisationId: ctx.organisationId,
        ownerUserId: ctx.userId,
        name: parsed.data.name.trim(),
        accountType: parsed.data.accountType,
        industry: parsed.data.industry || null,
        website: parsed.data.website || null,
        phone: parsed.data.phone || null,
        email: parsed.data.email || null,
        city: parsed.data.city || null,
        country: parsed.data.country,
        territory: parsed.data.territory,
        preferredLanguage: parsed.data.preferredLanguage,
        status: parsed.data.status,
        healthScore: parsed.data.healthScore,
        annualRevenue: parsed.data.annualRevenue || null,
        employeeCount: parsed.data.employeeCount ?? null,
      })
      .returning();

    await writeAuditLog(ctx, 'account.created', 'account', created.id, `Created account ${created.name}.`);
    res.status(201).json({ account: created });
  } catch (error) {
    console.error('Create account failed:', error);
    res.status(500).json({ error: 'Failed to create account.' });
  }
});

// Explicitly classify a CRM account for the MySource supplier directory.
crmRouter.patch('/accounts/:id/relationship-type', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'integrations:manage')) return;
    const accountId = Number(req.params['id']);
    if (!Number.isSafeInteger(accountId) || accountId <= 0) {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }
    const parsed = z.object({
      relationshipType: z.enum(['customer', 'supplier', 'partner', 'other']),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A valid relationship type is required.' });
      return;
    }
    const [account] = await db.select().from(accounts).where(and(
      eq(accounts.id, accountId),
      eq(accounts.tenantId, ctx.tenantId),
      isNull(accounts.deletedAt),
    )).limit(1);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const customFields = { ...(account.customFields ?? {}), mymark_relationship_type: parsed.data.relationshipType };
    const [updated] = await db.update(accounts).set({
      customFields,
      updatedAt: new Date(),
    }).where(and(
      eq(accounts.id, accountId),
      eq(accounts.tenantId, ctx.tenantId),
      isNull(accounts.deletedAt),
    )).returning();
    await writeAuditLog(
      ctx,
      'account.relationship_type_updated',
      'account',
      accountId,
      `Changed account "${account.name}" relationship type to ${parsed.data.relationshipType}.`,
    );
    res.json({ account: updated });
  } catch (error) {
    console.error('Update account relationship type failed:', error);
    res.status(500).json({ error: 'Failed to update account relationship type.' });
  }
});

crmRouter.get('/accounts/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const accountId = Number(req.params['id']);
    if (!Number.isInteger(accountId) || accountId <= 0) {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }

    const [account] = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, accountId),
          eq(accounts.tenantId, ctx.tenantId),
          isNull(accounts.deletedAt)
        )
      )
      .limit(1);

    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const [conRows, oppRows, intRows, comRows, taskRows, memRows, mapRows, userRows] = await Promise.all([
      db
        .select()
        .from(contacts)
        .where(
          and(
            eq(contacts.accountId, accountId),
            eq(contacts.tenantId, ctx.tenantId),
            isNull(contacts.deletedAt)
          )
        )
        .orderBy(desc(contacts.isPrimary), contacts.firstName),
      db
        .select()
        .from(opportunities)
        .where(
          and(
            eq(opportunities.accountId, accountId),
            eq(opportunities.tenantId, ctx.tenantId),
            isNull(opportunities.deletedAt)
          )
        )
        .orderBy(desc(opportunities.updatedAt)),
      db
        .select()
        .from(interactions)
        .where(and(eq(interactions.accountId, accountId), eq(interactions.tenantId, ctx.tenantId)))
        .orderBy(desc(interactions.occurredAt)),
      db
        .select()
        .from(commitments)
        .where(and(eq(commitments.accountId, accountId), eq(commitments.tenantId, ctx.tenantId)))
        .orderBy(commitments.dueDate),
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.accountId, accountId), eq(tasks.tenantId, ctx.tenantId)))
        .orderBy(tasks.dueDate),
      db
        .select()
        .from(customerMemories)
        .where(
          and(
            eq(customerMemories.accountId, accountId),
            eq(customerMemories.tenantId, ctx.tenantId)
          )
        )
        .orderBy(desc(customerMemories.createdAt)),
      db
        .select({
          id: externalRecordMappings.id,
          productKey: integrations.productKey,
          displayName: integrations.displayName,
          externalEntity: externalRecordMappings.externalEntity,
          externalId: externalRecordMappings.externalId,
          syncStatus: externalRecordMappings.syncStatus,
          lastSyncedAt: externalRecordMappings.lastSyncedAt,
        })
        .from(externalRecordMappings)
        .innerJoin(integrations, eq(externalRecordMappings.integrationId, integrations.id))
        .where(
          and(
            eq(externalRecordMappings.tenantId, ctx.tenantId),
            eq(externalRecordMappings.localEntity, 'account'),
            eq(externalRecordMappings.localId, accountId)
          )
        ),
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, ctx.tenantId)),
    ]);
    const userNames = new Map(userRows.map((u) => [u.id, u.fullName]));
    const todayIso = new Date().toISOString().slice(0, 10);

    res.json({
      account,
      contacts: conRows,
      opportunities: oppRows.map((o) => ({ ...o, accountName: account.name })),
      interactions: intRows.map((i) => ({ ...i, accountName: account.name })),
      commitments: decorateCommitments(comRows, userNames, todayIso).map((c) => ({ ...c, accountName: account.name })),
      tasks: taskRows.map((t) => ({ ...t, accountName: account.name })),
      memories: memRows,
      externalMappings: mapRows,
    });
  } catch (error) {
    console.error('Get account 360 failed:', error);
    res.status(500).json({ error: 'Failed to load Customer 360.' });
  }
});

const patchAccountSchema = z.object({
  status: z.enum(['active', 'prospect', 'at_risk', 'churned']).optional(),
  healthScore: z.number().int().min(0).max(100).optional(),
  industry: z.string().max(80).optional(),
  territory: z.string().max(80).optional(),
  preferredLanguage: z.string().max(20).optional(),
  city: z.string().max(80).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().email().optional().or(z.literal('')),
});

crmRouter.patch('/accounts/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:write')) return;

    const accountId = Number(req.params['id']);
    const parsed = patchAccountSchema.safeParse(req.body);
    if (!Number.isInteger(accountId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid account update payload.' });
      return;
    }

    const [updated] = await db
      .update(accounts)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(
        and(
          eq(accounts.id, accountId),
          eq(accounts.tenantId, ctx.tenantId),
          isNull(accounts.deletedAt)
        )
      )
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    await writeAuditLog(ctx, 'account.updated', 'account', updated.id, `Updated ${updated.name}.`);
    res.json({ account: updated });
  } catch (error) {
    console.error('Patch account failed:', error);
    res.status(500).json({ error: 'Failed to update account.' });
  }
});

crmRouter.delete('/accounts/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:write')) return;

    const accountId = Number(req.params['id']);
    if (!Number.isInteger(accountId)) {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }

    const [archived] = await db
      .update(accounts)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(accounts.id, accountId), eq(accounts.tenantId, ctx.tenantId)))
      .returning();

    if (!archived) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    await writeAuditLog(ctx, 'account.archived', 'account', archived.id, `Archived account ${archived.name}.`);
    res.json({ success: true });
  } catch (error) {
    console.error('Delete account failed:', error);
    res.status(500).json({ error: 'Failed to archive account.' });
  }
});

// ============================================================================
// CONTACTS & STAKEHOLDER RELATIONSHIP MAPPING
// ============================================================================

const createContactSchema = z.object({
  firstName: z.string().min(1).max(60),
  lastName: z.string().min(1).max(60),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().max(40).optional(),
  jobTitle: z.string().max(80).optional(),
  department: z.string().max(80).optional(),
  relationshipRole: z
    .enum(['decision_maker', 'influencer', 'buyer', 'approver', 'champion', 'detractor', 'stakeholder'])
    .default('stakeholder'),
  influenceLevel: z.enum(['high', 'medium', 'low']).default('medium'),
  sentiment: z.enum(['positive', 'neutral', 'cautious', 'negative']).default('neutral'),
  preferredLanguage: z.string().max(20).default('en'),
  isPrimary: z.boolean().default(false),
  relationshipStrength: z.enum(['strong', 'moderate', 'weak', 'unknown']).default('unknown'),
  notes: z.string().max(500).optional(),
});

crmRouter.post('/accounts/:id/contacts', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'contacts:write')) return;

    const accountId = Number(req.params['id']);
    const parsed = createContactSchema.safeParse(req.body);
    if (!Number.isInteger(accountId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid contact payload.' });
      return;
    }

    const acc = await findActiveAccount(ctx.tenantId, accountId);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const [created] = await db
      .insert(contacts)
      .values({
        tenantId: ctx.tenantId,
        accountId,
        ...parsed.data,
        email: parsed.data.email || null,
        phone: parsed.data.phone || null,
        jobTitle: parsed.data.jobTitle || null,
        department: parsed.data.department || null,
        notes: parsed.data.notes || null,
      })
      .returning();

    await writeAuditLog(
      ctx,
      'contact.created',
      'contact',
      created.id,
      `Added ${created.firstName} ${created.lastName} (${created.relationshipRole}) to ${acc.name}.`
    );

    res.status(201).json({ contact: created });
  } catch (error) {
    console.error('Create contact failed:', error);
    res.status(500).json({ error: 'Failed to add stakeholder contact.' });
  }
});

// ============================================================================
// INTERACTIONS (MULTILINGUAL INGESTION + COMMITMENT & MEMORY EXTRACTION)
// ============================================================================

const createInteractionSchema = z.object({
  channel: z
    .enum(['call', 'transcript', 'meeting', 'email', 'message', 'note', 'document', 'sales_agent_iq'])
    .default('meeting'),
  subject: z.string().min(2).max(160),
  rawContent: z.string().min(5).max(5000),
  contactId: z.number().int().optional(),
  opportunityId: z.number().int().optional(),
  provenanceSource: z.string().max(100).default('CRM Direct Log'),
  consentVerified: z.boolean().default(true),
  autoExtractIntelligence: z.boolean().default(true),
});

crmRouter.post('/accounts/:id/interactions', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'interactions:write')) return;

    const accountId = Number(req.params['id']);
    const parsed = createInteractionSchema.safeParse(req.body);
    if (!Number.isInteger(accountId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid interaction payload.' });
      return;
    }

    const acc = await findActiveAccount(ctx.tenantId, accountId);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const linkError = await validateLinkedRecords({
      tenantId: ctx.tenantId,
      accountId,
      contactId: parsed.data.contactId ?? null,
      opportunityId: parsed.data.opportunityId ?? null,
    });
    if (linkError) {
      res.status(400).json({ error: linkError });
      return;
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    let detectedLanguage = acc.preferredLanguage || 'en';
    let sentiment = 'neutral';
    let summary: string | null = null;
    let signals: {
      requirements?: string[];
      objections?: string[];
      competitors?: string[];
      promises?: string[];
      nextSteps?: string[];
    } = {};
    let extractedPromises: Array<{ title: string; dueDate: string; sourceQuote: string }> = [];
    let extractedMemories: Array<{
      memoryType: string;
      category: string;
      content: string;
      confidence: number;
    }> = [];
    let aiLog: { model: string; status: string; latencyMs: number } | null = null;

    if (parsed.data.autoExtractIntelligence) {
      const extraction = await extractInteractionIntelligence({
        accountName: acc.name,
        channel: parsed.data.channel,
        subject: parsed.data.subject,
        rawContent: parsed.data.rawContent,
        todayIso,
      });

      detectedLanguage = extraction.extracted.detectedLanguage || 'en';
      sentiment = ['positive', 'neutral', 'cautious', 'negative'].includes(
        extraction.extracted.sentiment
      )
        ? extraction.extracted.sentiment
        : 'neutral';
      summary = extraction.extracted.summary || null;
      signals = {
        requirements: extraction.extracted.requirements ?? [],
        objections: extraction.extracted.objections ?? [],
        competitors: extraction.extracted.competitors ?? [],
        promises: (extraction.extracted.promises ?? []).map((p: { title: string }) => p.title),
        nextSteps: extraction.extracted.nextSteps ?? [],
      };
      extractedPromises = extraction.extracted.promises ?? [];
      extractedMemories = extraction.extracted.memories ?? [];
      aiLog = { model: extraction.model, status: extraction.status, latencyMs: extraction.latencyMs };
    }

    const MEMORY_CATEGORIES = ['requirement', 'preference', 'objection', 'agreement', 'buying_signal', 'risk'];

    // One transaction: interaction, account timestamp, proposed commitments and memories
    // are written together or not at all (audit finding S5).
    const { created, createdCommitments, createdMemories } = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(interactions)
        .values({
          tenantId: ctx.tenantId,
          accountId,
          contactId: parsed.data.contactId ?? null,
          opportunityId: parsed.data.opportunityId ?? null,
          ownerUserId: ctx.userId,
          channel: parsed.data.channel,
          subject: parsed.data.subject.trim(),
          rawContent: parsed.data.rawContent.trim(),
          originalLanguage: detectedLanguage,
          sentiment,
          extractedSummary: summary,
          extractedSignals: signals,
          provenanceSource: parsed.data.provenanceSource,
          consentVerified: parsed.data.consentVerified,
          occurredAt: new Date(),
        })
        .returning();

      await tx
        .update(accounts)
        .set({ lastInteractionAt: new Date(), updatedAt: new Date() })
        .where(and(eq(accounts.id, accountId), eq(accounts.tenantId, ctx.tenantId)));

      // AI-extracted promises are stored as PROPOSED commitments. They do not count as
      // open work until a person confirms them in the commitment ledger (audit finding S3).
      const createdCommitments = [];
      for (const p of extractedPromises.slice(0, 3)) {
        if (p?.title) {
          const [c] = await tx
            .insert(commitments)
            .values({
              tenantId: ctx.tenantId,
              accountId,
              contactId: parsed.data.contactId ?? null,
              opportunityId: parsed.data.opportunityId ?? null,
              interactionId: created.id,
              ownerUserId: ctx.userId,
              promisedBy: ctx.fullName,
              title: String(p.title).slice(0, 180),
              dueDate: /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate) ? p.dueDate : todayIso,
              status: 'proposed',
              source: 'ai_extraction',
              sourceQuote: p.sourceQuote ? String(p.sourceQuote).slice(0, 300) : null,
            })
            .returning();
          createdCommitments.push(c);
        }
      }

      // AI-extracted memories are always stored as unverified AI inferences; a person
      // promotes them to verified facts in the Customer Memory tab.
      const createdMemories = [];
      for (const m of extractedMemories.slice(0, 3)) {
        if (m?.content) {
          const [mem] = await tx
            .insert(customerMemories)
            .values({
              tenantId: ctx.tenantId,
              accountId,
              interactionId: created.id,
              memoryType: 'ai_inference',
              category: MEMORY_CATEGORIES.includes(m.category) ? m.category : 'requirement',
              content: String(m.content).slice(0, 300),
              sourceRef: `AI extraction · ${parsed.data.channel} · ${parsed.data.subject}`,
              confidence: Math.min(100, Math.max(10, Number(m.confidence) || 60)),
              verified: false,
              createdByUserId: ctx.userId,
            })
            .returning();
          createdMemories.push(mem);
        }
      }

      if (aiLog) {
        await tx.insert(aiExecutionLogs).values({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          feature: 'interaction_extract',
          ...aiLog,
        });
      }

      return { created, createdCommitments, createdMemories };
    });

    await writeAuditLog(
      ctx,
      'interaction.logged',
      'interaction',
      created.id,
      `Logged ${created.channel} with ${acc.name} (${detectedLanguage}); AI proposed ${createdCommitments.length} commitment(s) for review and ${createdMemories.length} unverified memory record(s).`
    );

    res.status(201).json({
      interaction: created,
      extractedCommitments: createdCommitments,
      extractedMemories: createdMemories,
    });
  } catch (error) {
    console.error('Create interaction failed:', error);
    res.status(500).json({ error: 'Failed to log customer interaction.' });
  }
});

// ============================================================================
// CUSTOMER MEMORY ENGINE (MANUAL ADD & VERIFICATION)
// ============================================================================

const createMemorySchema = z.object({
  memoryType: z.enum(['verified_fact', 'ai_inference', 'user_opinion', 'historical']),
  category: z.enum(['requirement', 'preference', 'objection', 'agreement', 'buying_signal', 'risk']),
  content: z.string().min(3).max(400),
  sourceRef: z.string().min(2).max(160),
  confidence: z.number().int().min(10).max(100).default(95),
});

crmRouter.post('/accounts/:id/memories', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'memories:write')) return;

    const accountId = Number(req.params['id']);
    const parsed = createMemorySchema.safeParse(req.body);
    if (!Number.isInteger(accountId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid memory payload.' });
      return;
    }

    const acc = await findActiveAccount(ctx.tenantId, accountId);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const [created] = await db
      .insert(customerMemories)
      .values({
        tenantId: ctx.tenantId,
        accountId,
        ...parsed.data,
        verified: parsed.data.memoryType === 'verified_fact',
        createdByUserId: ctx.userId,
      })
      .returning();

    await writeAuditLog(ctx, 'memory.recorded', 'memory', created.id, `Recorded ${created.memoryType} (${created.category}) for account #${accountId}.`);
    res.status(201).json({ memory: created });
  } catch (error) {
    console.error('Create memory failed:', error);
    res.status(500).json({ error: 'Failed to store customer memory.' });
  }
});

crmRouter.patch('/memories/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'memories:write')) return;

    const memoryId = Number(req.params['id']);
    const schema = z.object({
      verified: z.boolean().optional(),
      memoryType: z.enum(['verified_fact', 'ai_inference', 'user_opinion', 'historical']).optional(),
      content: z.string().min(3).max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(memoryId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid memory update.' });
      return;
    }

    const [updated] = await db
      .update(customerMemories)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(customerMemories.id, memoryId), eq(customerMemories.tenantId, ctx.tenantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Memory record not found.' });
      return;
    }

    await writeAuditLog(ctx, 'memory.updated', 'memory', updated.id, `Memory updated (${updated.memoryType}, verified: ${updated.verified}).`);
    res.json({ memory: updated });
  } catch (error) {
    console.error('Update memory failed:', error);
    res.status(500).json({ error: 'Failed to update customer memory.' });
  }
});

// ============================================================================
// LEADS MANAGEMENT & ONE-CLICK CONVERSION
// ============================================================================

crmRouter.get('/leads', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'leads:read')) return;

    const rows = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, ctx.tenantId), isNull(leads.deletedAt)))
      .orderBy(desc(leads.createdAt));

    res.json({ leads: rows });
  } catch (error) {
    console.error('List leads failed:', error);
    res.status(500).json({ error: 'Failed to load leads.' });
  }
});

const createLeadSchema = z.object({
  firstName: z.string().min(1).max(60),
  lastName: z.string().min(1).max(60),
  companyName: z.string().min(2).max(120),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().max(40).optional(),
  source: z
    .enum(['manual', 'csv', 'web_form', 'api', 'referral', 'campaign', 'email', 'sales_agent_iq'])
    .default('manual'),
  campaign: z.string().max(100).optional(),
  fitScore: z.number().int().min(0).max(100).default(72),
  buyingIntent: z.enum(['high', 'medium', 'low']).default('medium'),
  budgetIndicator: z.string().max(120).optional(),
  authority: z.string().max(100).optional(),
  requirements: z.string().max(600).optional(),
  timeline: z.string().max(80).optional(),
});

crmRouter.post('/leads', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'leads:write')) return;

    const parsed = createLeadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid lead payload.', details: parsed.error.flatten() });
      return;
    }

    const [created] = await db
      .insert(leads)
      .values({
        tenantId: ctx.tenantId,
        organisationId: ctx.organisationId,
        ownerUserId: ctx.userId,
        ...parsed.data,
        email: parsed.data.email || null,
        phone: parsed.data.phone || null,
        campaign: parsed.data.campaign || null,
        budgetIndicator: parsed.data.budgetIndicator || null,
        authority: parsed.data.authority || null,
        requirements: parsed.data.requirements || null,
        timeline: parsed.data.timeline || null,
      })
      .returning();

    await writeAuditLog(
      ctx,
      'lead.created',
      'lead',
      created.id,
      `Captured lead ${created.firstName} ${created.lastName} (${created.companyName}).`
    );
    res.status(201).json({ lead: created });
  } catch (error) {
    console.error('Create lead failed:', error);
    res.status(500).json({ error: 'Failed to create lead.' });
  }
});

crmRouter.patch('/leads/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'leads:write')) return;

    const leadId = Number(req.params['id']);
    const schema = z.object({
      status: z.enum(['new', 'contacted', 'qualified', 'unqualified', 'converted']).optional(),
      fitScore: z.number().int().min(0).max(100).optional(),
      buyingIntent: z.enum(['high', 'medium', 'low']).optional(),
      requirements: z.string().max(600).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(leadId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid lead update.' });
      return;
    }

    const [updated] = await db
      .update(leads)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(leads.id, leadId), eq(leads.tenantId, ctx.tenantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }

    res.json({ lead: updated });
  } catch (error) {
    console.error('Patch lead failed:', error);
    res.status(500).json({ error: 'Failed to update lead.' });
  }
});

crmRouter.post('/leads/:id/convert', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'leads:write')) return;

    const leadId = Number(req.params['id']);
    const schema = z.object({
      opportunityName: z.string().min(2).max(150).optional(),
      amount: z.string().default('500000'),
      expectedCloseDate: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!Number.isInteger(leadId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid lead conversion parameters.' });
      return;
    }

    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.tenantId, ctx.tenantId), isNull(leads.deletedAt)))
      .limit(1);

    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }

    if (lead.status === 'converted') {
      res.status(409).json({ error: 'Lead has already been converted.' });
      return;
    }

    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, ctx.tenantId)).limit(1);

    const converted = await db.transaction(async (tx) => {
      const [account] = await tx
        .insert(accounts)
        .values({
          tenantId: ctx.tenantId,
          organisationId: ctx.organisationId,
          ownerUserId: ctx.userId,
          name: lead.companyName,
          accountType: 'company',
          email: lead.email,
          phone: lead.phone,
          status: 'prospect',
          healthScore: Math.max(60, lead.fitScore),
        })
        .returning();

      const [contact] = await tx
        .insert(contacts)
        .values({
          tenantId: ctx.tenantId,
          accountId: account.id,
          firstName: lead.firstName,
          lastName: lead.lastName,
          email: lead.email,
          phone: lead.phone,
          jobTitle: lead.authority,
          relationshipRole: 'decision_maker',
          influenceLevel: 'high',
          sentiment: 'positive',
          isPrimary: true,
        })
        .returning();

      const closeDate =
        parsed.data.expectedCloseDate ||
        new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

      const [opportunity] = await tx
        .insert(opportunities)
        .values({
          tenantId: ctx.tenantId,
          organisationId: ctx.organisationId,
          accountId: account.id,
          primaryContactId: contact.id,
          ownerUserId: ctx.userId,
          name: parsed.data.opportunityName || `${lead.companyName} — Commercial Rollout`,
          stage: 'qualification',
          amount: parsed.data.amount,
          currency: tenant?.currency ?? 'INR',
          probability: 40,
          expectedCloseDate: closeDate,
          riskLevel: 'low',
          nextBestAction: 'Confirm commercial scope and technical stakeholders.',
          status: 'open',
        })
        .returning();

      if (lead.requirements) {
        await tx.insert(customerMemories).values({
          tenantId: ctx.tenantId,
          accountId: account.id,
          memoryType: 'verified_fact',
          category: 'requirement',
          content: lead.requirements,
          sourceRef: `Lead Conversion (${lead.source})`,
          confidence: 95,
          verified: true,
          createdByUserId: ctx.userId,
        });
      }

      await tx
        .update(leads)
        .set({
          status: 'converted',
          convertedAccountId: account.id,
          updatedAt: new Date(),
        })
        .where(eq(leads.id, lead.id));

      return { account, contact, opportunity };
    });

    await writeAuditLog(
      ctx,
      'lead.converted',
      'lead',
      lead.id,
      `Converted lead ${lead.companyName} into Account #${converted.account.id} and Opportunity #${converted.opportunity.id}.`
    );

    res.status(201).json(converted);
  } catch (error) {
    console.error('Convert lead failed:', error);
    res.status(500).json({ error: 'Failed to convert lead.' });
  }
});

// ============================================================================
// OPPORTUNITIES (KANBAN & TABLE PIPELINE)
// ============================================================================

crmRouter.get('/opportunities', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'opportunities:read')) return;

    const [oppRows, accRows] = await Promise.all([
      db
        .select()
        .from(opportunities)
        .where(and(eq(opportunities.tenantId, ctx.tenantId), isNull(opportunities.deletedAt)))
        .orderBy(desc(opportunities.updatedAt)),
      db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(eq(accounts.tenantId, ctx.tenantId)),
    ]);

    const accMap = new Map(accRows.map((a) => [a.id, a.name]));
    res.json({
      opportunities: oppRows.map((o) => ({
        ...o,
        accountName: accMap.get(o.accountId) ?? 'Account',
      })),
    });
  } catch (error) {
    console.error('List opportunities failed:', error);
    res.status(500).json({ error: 'Failed to load opportunities.' });
  }
});

const createOppSchema = z.object({
  accountId: z.number().int().positive(),
  name: z.string().min(2).max(160),
  stage: z
    .enum(['discovery', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost'])
    .default('discovery'),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/, 'Amount must be numeric'),
  probability: z.number().int().min(0).max(100).default(30),
  expectedCloseDate: z.string().optional(),
  products: z.array(z.string()).default([]),
  competitors: z.array(z.string()).default([]),
  riskLevel: z.enum(['low', 'medium', 'high']).default('low'),
  riskReason: z.string().max(300).optional(),
  nextBestAction: z.string().max(300).optional(),
});

crmRouter.post('/opportunities', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'opportunities:write')) return;

    const parsed = createOppSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid opportunity payload.', details: parsed.error.flatten() });
      return;
    }

    const [tenant] = await db.select().from(tenants).where(eq(tenants.id, ctx.tenantId)).limit(1);
    const acc = await findActiveAccount(ctx.tenantId, parsed.data.accountId);
    if (!acc) {
      res.status(404).json({ error: 'Target account not found.' });
      return;
    }

    const status =
      parsed.data.stage === 'closed_won'
        ? 'won'
        : parsed.data.stage === 'closed_lost'
          ? 'lost'
          : 'open';

    const [created] = await db
      .insert(opportunities)
      .values({
        tenantId: ctx.tenantId,
        organisationId: ctx.organisationId,
        ownerUserId: ctx.userId,
        currency: tenant?.currency ?? 'INR',
        status,
        ...parsed.data,
        expectedCloseDate: parsed.data.expectedCloseDate || null,
        riskReason: parsed.data.riskReason || null,
        nextBestAction: parsed.data.nextBestAction || null,
      })
      .returning();

    await writeAuditLog(
      ctx,
      'opportunity.created',
      'opportunity',
      created.id,
      `Created opportunity "${created.name}" (${created.currency} ${created.amount}) for ${acc.name}.`
    );

    res.status(201).json({ opportunity: { ...created, accountName: acc.name } });
  } catch (error) {
    console.error('Create opportunity failed:', error);
    res.status(500).json({ error: 'Failed to create opportunity.' });
  }
});

const patchOppSchema = z.object({
  stage: z
    .enum(['discovery', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost'])
    .optional(),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  probability: z.number().int().min(0).max(100).optional(),
  riskLevel: z.enum(['low', 'medium', 'high']).optional(),
  riskReason: z.string().max(300).nullable().optional(),
  nextBestAction: z.string().max(300).nullable().optional(),
  expectedCloseDate: z.string().nullable().optional(),
});

crmRouter.patch('/opportunities/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'opportunities:write')) return;

    const oppId = Number(req.params['id']);
    const parsed = patchOppSchema.safeParse(req.body);
    if (!Number.isInteger(oppId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid opportunity update.' });
      return;
    }

    const stageProbDefaults: Record<string, number> = {
      discovery: 25,
      qualification: 45,
      proposal: 65,
      negotiation: 80,
      closed_won: 100,
      closed_lost: 0,
    };

    const nextStage = parsed.data.stage;
    const patch: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
    if (nextStage) {
      patch['status'] =
        nextStage === 'closed_won' ? 'won' : nextStage === 'closed_lost' ? 'lost' : 'open';
      if (parsed.data.probability === undefined) {
        patch['probability'] = stageProbDefaults[nextStage] ?? 50;
      }
    }

    const [updated] = await db
      .update(opportunities)
      .set(patch)
      .where(and(eq(opportunities.id, oppId), eq(opportunities.tenantId, ctx.tenantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Opportunity not found.' });
      return;
    }

    await writeAuditLog(
      ctx,
      'opportunity.updated',
      'opportunity',
      updated.id,
      `Updated opportunity "${updated.name}" to stage ${updated.stage}.`
    );
    res.json({ opportunity: updated });
  } catch (error) {
    console.error('Patch opportunity failed:', error);
    res.status(500).json({ error: 'Failed to update opportunity.' });
  }
});

// ============================================================================
// COMMITMENTS INTELLIGENCE
// ============================================================================

crmRouter.get('/commitments', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const today = new Date().toISOString().slice(0, 10);
    const rows = await db
      .select({ commitment: commitments, accountName: accounts.name, ownerName: users.fullName })
      .from(commitments)
      .innerJoin(accounts, and(eq(accounts.id, commitments.accountId), isNull(accounts.deletedAt)))
      .leftJoin(users, eq(users.id, commitments.ownerUserId))
      .where(eq(commitments.tenantId, ctx.tenantId))
      .orderBy(commitments.dueDate);

    res.json({
      commitments: rows.map(({ commitment: c, accountName, ownerName }) => ({
        ...c,
        status: deriveCommitmentStatus(c.status, c.dueDate, today),
        accountName,
        ownerName: ownerName ?? null,
      })),
    });
  } catch (error) {
    console.error('List commitments failed:', error);
    res.status(500).json({ error: 'Failed to load commitments.' });
  }
});

const createCommitmentSchema = z.object({
  accountId: z.number().int().positive(),
  contactId: z.number().int().positive().nullable().optional(),
  opportunityId: z.number().int().positive().nullable().optional(),
  ownerUserId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(3).max(200),
  description: z.string().max(500).optional(),
  promisedBy: z.string().min(2).max(100).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceQuote: z.string().max(400).optional(),
  // 'copilot' marks a commitment a user approved from an AI Copilot proposal (audit trail)
  source: z.enum(['manual', 'copilot']).default('manual'),
});

crmRouter.post('/commitments', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'commitments:write')) return;

    const parsed = createCommitmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid commitment payload.', details: parsed.error.flatten() });
      return;
    }

    const acc = await findActiveAccount(ctx.tenantId, parsed.data.accountId);
    if (!acc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const linkError = await validateLinkedRecords({
      tenantId: ctx.tenantId,
      accountId: acc.id,
      contactId: parsed.data.contactId ?? null,
      opportunityId: parsed.data.opportunityId ?? null,
      userId: parsed.data.ownerUserId ?? null,
    });
    if (linkError) {
      res.status(400).json({ error: linkError });
      return;
    }

    const [created] = await db
      .insert(commitments)
      .values({
        tenantId: ctx.tenantId,
        accountId: acc.id,
        contactId: parsed.data.contactId ?? null,
        opportunityId: parsed.data.opportunityId ?? null,
        ownerUserId: parsed.data.ownerUserId ?? ctx.userId,
        promisedBy: parsed.data.promisedBy || ctx.fullName,
        title: parsed.data.title,
        description: parsed.data.description || null,
        dueDate: parsed.data.dueDate,
        sourceQuote: parsed.data.sourceQuote || null,
        status: 'open',
        source: parsed.data.source,
      })
      .returning();

    await writeAuditLog(
      ctx,
      parsed.data.source === 'copilot' ? 'commitment.created_from_ai_proposal' : 'commitment.created',
      'commitment',
      created.id,
      `Logged commitment "${created.title}" for ${acc.name}, due ${created.dueDate}${
        parsed.data.source === 'copilot' ? ' (approved from AI Copilot proposal)' : ''
      }.`
    );

    res.status(201).json({ commitment: created });
  } catch (error) {
    console.error('Create commitment failed:', error);
    res.status(500).json({ error: 'Failed to create commitment.' });
  }
});

const patchCommitmentSchema = z.object({
  status: z.enum(['open', 'at_risk', 'completed', 'cancelled']).optional(),
  completionEvidence: z.string().trim().max(400).optional(),
  cancelReason: z.string().trim().max(400).optional(),
  title: z.string().trim().min(3).max(200).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ownerUserId: z.number().int().positive().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  opportunityId: z.number().int().positive().nullable().optional(),
});

crmRouter.patch('/commitments/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'commitments:write')) return;

    const id = Number(req.params['id']);
    const parsed = patchCommitmentSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid commitment update.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(commitments)
      .where(and(eq(commitments.id, id), eq(commitments.tenantId, ctx.tenantId)))
      .limit(1);
    if (!existing || !(await findActiveAccount(ctx.tenantId, existing.accountId))) {
      res.status(404).json({ error: 'Commitment not found.' });
      return;
    }

    const d = parsed.data;
    const patch: Partial<typeof commitments.$inferInsert> = { updatedAt: new Date() };

    if (d.status && d.status !== existing.status) {
      const transitionError = validateCommitmentTransition({
        from: existing.status,
        to: d.status,
        completionEvidence: d.completionEvidence,
        cancelReason: d.cancelReason,
      });
      if (transitionError) {
        res.status(400).json({ error: transitionError });
        return;
      }
      patch.status = d.status;
      if (d.status === 'completed') {
        patch.completedAt = new Date();
        patch.completionEvidence = d.completionEvidence!;
      } else if (d.status === 'cancelled') {
        patch.cancelReason = d.cancelReason!;
        patch.completedAt = null;
      } else {
        patch.completedAt = null;
      }
    } else if (d.completionEvidence !== undefined && existing.status === 'completed') {
      patch.completionEvidence = d.completionEvidence;
    }

    if (d.title !== undefined) patch.title = d.title;
    if (d.dueDate !== undefined) patch.dueDate = d.dueDate;

    const linkError = await validateLinkedRecords({
      tenantId: ctx.tenantId,
      accountId: existing.accountId,
      contactId: d.contactId ?? null,
      opportunityId: d.opportunityId ?? null,
      userId: d.ownerUserId ?? null,
    });
    if (linkError) {
      res.status(400).json({ error: linkError });
      return;
    }
    if (d.ownerUserId !== undefined) patch.ownerUserId = d.ownerUserId;
    if (d.contactId !== undefined) patch.contactId = d.contactId;
    if (d.opportunityId !== undefined) patch.opportunityId = d.opportunityId;

    const [updated] = await db
      .update(commitments)
      .set(patch)
      .where(and(eq(commitments.id, id), eq(commitments.tenantId, ctx.tenantId)))
      .returning();

    const changed = Object.keys(d).join(', ') || 'nothing';
    await writeAuditLog(
      ctx,
      existing.status === 'proposed' && updated.status === 'open'
        ? 'commitment.confirmed'
        : existing.status === 'proposed' && updated.status === 'cancelled'
          ? 'commitment.dismissed'
          : 'commitment.updated',
      'commitment',
      updated.id,
      `Commitment "${updated.title}": ${existing.status} → ${updated.status} (fields: ${changed}).`
    );

    res.json({ commitment: updated });
  } catch (error) {
    console.error('Update commitment failed:', error);
    res.status(500).json({ error: 'Failed to update commitment.' });
  }
});

// ============================================================================
// TASKS
// ============================================================================

crmRouter.get('/tasks', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'accounts:read')) return;

    const [taskRows, accRows] = await Promise.all([
      db.select().from(tasks).where(eq(tasks.tenantId, ctx.tenantId)).orderBy(tasks.dueDate),
      db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(eq(accounts.tenantId, ctx.tenantId)),
    ]);

    const accMap = new Map(accRows.map((a) => [a.id, a.name]));
    res.json({
      tasks: taskRows.map((t) => ({
        ...t,
        accountName: t.accountId ? (accMap.get(t.accountId) ?? null) : null,
      })),
    });
  } catch (error) {
    console.error('List tasks failed:', error);
    res.status(500).json({ error: 'Failed to load tasks.' });
  }
});

const createTaskSchema = z.object({
  title: z.string().min(2).max(200),
  description: z.string().max(500).optional(),
  accountId: z.number().int().positive().optional().nullable(),
  opportunityId: z.number().int().positive().optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

crmRouter.post('/tasks', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'tasks:write')) return;

    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid task payload.' });
      return;
    }

    if (parsed.data.accountId) {
      const acc = await findActiveAccount(ctx.tenantId, parsed.data.accountId);
      if (!acc) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
    }

    const linkError = await validateLinkedRecords({
      tenantId: ctx.tenantId,
      accountId: parsed.data.accountId ?? null,
      opportunityId: parsed.data.opportunityId ?? null,
    });
    if (linkError) {
      res.status(400).json({ error: linkError });
      return;
    }

    const [created] = await db
      .insert(tasks)
      .values({
        tenantId: ctx.tenantId,
        accountId: parsed.data.accountId ?? null,
        opportunityId: parsed.data.opportunityId ?? null,
        assigneeUserId: ctx.userId,
        createdByUserId: ctx.userId,
        title: parsed.data.title.trim(),
        description: parsed.data.description || null,
        priority: parsed.data.priority,
        status: 'todo',
        dueDate: parsed.data.dueDate,
      })
      .returning();

    await writeAuditLog(ctx, 'task.created', 'task', created.id, `Created task "${created.title}" due ${created.dueDate}.`);
    res.status(201).json({ task: created });
  } catch (error) {
    console.error('Create task failed:', error);
    res.status(500).json({ error: 'Failed to create task.' });
  }
});

crmRouter.patch('/tasks/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'tasks:write')) return;

    const id = Number(req.params['id']);
    const schema = z.object({
      status: z.enum(['todo', 'in_progress', 'done']).optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid task update.' });
      return;
    }

    const [updated] = await db
      .update(tasks)
      .set({
        ...parsed.data,
        // Only touch completedAt when the status itself changes (previously any edit cleared it).
        ...(parsed.data.status !== undefined
          ? { completedAt: parsed.data.status === 'done' ? new Date() : null }
          : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(tasks.id, id), eq(tasks.tenantId, ctx.tenantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    if (parsed.data.status) {
      await writeAuditLog(ctx, 'task.updated', 'task', updated.id, `Task "${updated.title}" marked ${updated.status}.`);
    }
    res.json({ task: updated });
  } catch (error) {
    console.error('Update task failed:', error);
    res.status(500).json({ error: 'Failed to update task.' });
  }
});

// ============================================================================
// WORKFLOWS, INTEGRATIONS REGISTRY & ENTERPRISE GOVERNANCE
// ============================================================================

crmRouter.get('/workflows', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'workflows:manage')) return;

    const rows = await db
      .select()
      .from(workflows)
      .where(eq(workflows.tenantId, ctx.tenantId))
      .orderBy(workflows.id);
    res.json({ workflows: rows });
  } catch (error) {
    console.error('List workflows failed:', error);
    res.status(500).json({ error: 'Failed to load workflows.' });
  }
});

crmRouter.patch('/workflows/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'workflows:manage')) return;

    const id = Number(req.params['id']);
    const schema = z.object({
      isActive: z.boolean().optional(),
      requiresApproval: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid workflow update.' });
      return;
    }

    const [updated] = await db
      .update(workflows)
      .set(parsed.data)
      .where(and(eq(workflows.id, id), eq(workflows.tenantId, ctx.tenantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }

    res.json({ workflow: updated });
  } catch (error) {
    console.error('Update workflow failed:', error);
    res.status(500).json({ error: 'Failed to update workflow.' });
  }
});

crmRouter.get('/integrations', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'integrations:manage')) return;

    const rows = await db
      .select()
      .from(integrations)
      .where(eq(integrations.tenantId, ctx.tenantId))
      .orderBy(integrations.id);
    res.json({ integrations: rows });
  } catch (error) {
    console.error('List integrations failed:', error);
    res.status(500).json({ error: 'Failed to load integration registry.' });
  }
});

crmRouter.patch('/integrations/:id', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'integrations:manage')) return;

    const id = Number(req.params['id']);
    const schema = z.object({
      status: z.enum(['connected', 'disconnected', 'configured']).optional(),
      endpointUrl: z.string().max(240).nullable().optional(),
      subscribedEvents: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ error: 'Invalid integration configuration.' });
      return;
    }

    if (parsed.data.endpointUrl && !isSafeHttpUrl(parsed.data.endpointUrl)) {
      res.status(400).json({ error: 'Endpoint URL must be a valid public https/http address.' });
      return;
    }

    const [updated] = await db
      .update(integrations)
      .set({
        ...parsed.data,
        lastSyncAt: parsed.data.status === 'configured' || parsed.data.status === 'connected' ? new Date() : null,
      })
      .where(and(eq(integrations.id, id), eq(integrations.tenantId, ctx.tenantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Integration not found.' });
      return;
    }

    await writeAuditLog(
      ctx,
      'integration.configured',
      'integration',
      updated.id,
      `Updated ${updated.displayName} integration status to ${updated.status}.`
    );

    res.json({ integration: updated });
  } catch (error) {
    console.error('Update integration failed:', error);
    res.status(500).json({ error: 'Failed to update integration.' });
  }
});

crmRouter.get('/governance', async (req: AuthRequest, res) => {
  try {
    const ctx = await resolveTenantContext(req, res);
    if (!ctx) return;
    if (!requirePermission(ctx, res, 'audit:read')) return;

    const [roleRows, teamRows, orgRows, entRows, auditRows, aiRows] = await Promise.all([
      db.select().from(roles).where(eq(roles.tenantId, ctx.tenantId)),
      db.select().from(teams).where(eq(teams.tenantId, ctx.tenantId)),
      db.select().from(organisations).where(eq(organisations.tenantId, ctx.tenantId)),
      db.select().from(entitlements).where(eq(entitlements.tenantId, ctx.tenantId)),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, ctx.tenantId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(40),
      db
        .select()
        .from(aiExecutionLogs)
        .where(eq(aiExecutionLogs.tenantId, ctx.tenantId))
        .orderBy(desc(aiExecutionLogs.createdAt))
        .limit(20),
    ]);

    res.json({
      roles: roleRows,
      teams: teamRows,
      organisations: orgRows,
      entitlements: entRows,
      auditLogs: auditRows,
      aiExecutionLogs: aiRows,
    });
  } catch (error) {
    console.error('Load governance failed:', error);
    res.status(500).json({ error: 'Failed to load governance records.' });
  }
});
