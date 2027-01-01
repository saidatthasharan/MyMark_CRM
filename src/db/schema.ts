import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// 1. TENANCY, COMMERCIAL CONFIGURATION & IDENTITY (RBAC)
// ============================================================================

export const tenants = pgTable('tenants', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  commercialMode: text('commercial_mode').notNull().default('standalone'), // 'standalone' | 'ecosystem'
  uxMode: text('ux_mode').notNull().default('smb'), // 'smb' | 'enterprise'
  currency: text('currency').notNull().default('INR'),
  defaultLanguage: text('default_language').notNull().default('en'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    planCode: text('plan_code').notNull().default('growth_standalone'),
    planName: text('plan_name').notNull().default('MyMark CRM Growth'),
    commercialMode: text('commercial_mode').notNull().default('standalone'),
    status: text('status').notNull().default('active'), // 'active' | 'trialing' | 'past_due'
    billingCycle: text('billing_cycle').notNull().default('annual'),
    renewsAt: timestamp('renews_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_subscriptions_tenant').on(t.tenantId)]
);

export const entitlements = pgTable(
  'entitlements',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    featureKey: text('feature_key').notNull(), // e.g., 'users', 'ai_queries_monthly', 'workflows', 'ecosystem_connectors', 'enterprise_rbac'
    label: text('label').notNull(),
    limitValue: integer('limit_value'), // null = unlimited
    usedValue: integer('used_value').notNull().default(0),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_entitlements_tenant_key').on(t.tenantId, t.featureKey),
    index('idx_entitlements_tenant').on(t.tenantId),
  ]
);

export const organisations = pgTable(
  'organisations',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    businessUnit: text('business_unit').notNull().default('Core Commercial'),
    territory: text('territory').notNull().default('India — National'),
    industry: text('industry').default('Technology & Services'),
    country: text('country').default('India'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_organisations_tenant').on(t.tenantId)]
);

export const roles = pgTable(
  'roles',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(), // 'owner' | 'admin' | 'manager' | 'rep' | 'viewer'
    isSystem: boolean('is_system').notNull().default(true),
    permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_roles_tenant_slug').on(t.tenantId, t.slug),
    index('idx_roles_tenant').on(t.tenantId),
  ]
);

export const teams = pgTable(
  'teams',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    organisationId: integer('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    territory: text('territory').default('All Regions'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_teams_tenant').on(t.tenantId)]
);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(), // Firebase Auth UID
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    avatarUrl: text('avatar_url'),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    organisationId: integer('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    roleId: integer('role_id').references(() => roles.id, { onDelete: 'set null' }),
    teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('active'),
    lastLoginAt: timestamp('last_login_at').defaultNow(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_users_tenant').on(t.tenantId)]
);

/**
 * Workspace invitations (Issue #3). Only a SHA-256 hash of the invitation token is stored;
 * the plaintext token is shown once to the inviter as a copyable link and never persisted.
 * Status is derived: accepted (acceptedAt) / revoked (revokedAt) / expired (expiresAt < now) / pending.
 */
export const workspaceInvitations = pgTable(
  'workspace_invitations',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(), // normalised: trimmed + lower-case
    roleId: integer('role_id')
      .references(() => roles.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    invitedByUserId: integer('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    sendCount: integer('send_count').notNull().default(1),
    lastSentAt: timestamp('last_sent_at').defaultNow().notNull(),
    acceptedAt: timestamp('accepted_at'),
    acceptedByUserId: integer('accepted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp('revoked_at'),
    revokedByUserId: integer('revoked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_workspace_invitations_tenant').on(t.tenantId, t.createdAt),
    // At most one open (not accepted, not revoked) invitation per email per workspace.
    uniqueIndex('uq_workspace_invitations_open_email')
      .on(t.tenantId, t.email)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
  ]
);

// ============================================================================
// 2. CRM CORE — ACCOUNTS (CUSTOMER 360), CONTACTS, RELATIONSHIPS
// ============================================================================

export const accounts = pgTable(
  'accounts',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    organisationId: integer('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    accountType: text('account_type').notNull().default('company'), // 'company' | 'individual'
    industry: text('industry'),
    website: text('website'),
    phone: text('phone'),
    email: text('email'),
    city: text('city'),
    country: text('country').default('India'),
    annualRevenue: numeric('annual_revenue', { precision: 14, scale: 2 }),
    employeeCount: integer('employee_count'),
    status: text('status').notNull().default('active'), // 'active' | 'prospect' | 'at_risk' | 'churned'
    healthScore: integer('health_score').notNull().default(78),
    territory: text('territory').default('South India'),
    preferredLanguage: text('preferred_language').notNull().default('en'),
    productsUsed: jsonb('products_used').$type<string[]>().notNull().default([]),
    customFields: jsonb('custom_fields').$type<Record<string, string>>().notNull().default({}),
    lastInteractionAt: timestamp('last_interaction_at'),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_accounts_tenant').on(t.tenantId),
    index('idx_accounts_tenant_status').on(t.tenantId, t.status),
  ]
);

export const contacts = pgTable(
  'contacts',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email'),
    phone: text('phone'),
    jobTitle: text('job_title'),
    department: text('department'),
    relationshipRole: text('relationship_role').notNull().default('stakeholder'),
    // 'decision_maker' | 'influencer' | 'buyer' | 'approver' | 'champion' | 'detractor' | 'stakeholder'
    influenceLevel: text('influence_level').notNull().default('medium'), // 'high' | 'medium' | 'low'
    sentiment: text('sentiment').notNull().default('neutral'), // 'positive' | 'neutral' | 'cautious' | 'negative'
    preferredLanguage: text('preferred_language').notNull().default('en'),
    isPrimary: boolean('is_primary').notNull().default(false),
    relationshipStrength: text('relationship_strength').notNull().default('unknown'),
    // 'strong' | 'moderate' | 'weak' | 'unknown' — strength of OUR relationship with this person
    notes: text('notes'),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_contacts_tenant').on(t.tenantId),
    index('idx_contacts_account').on(t.accountId),
  ]
);

export const contactRelationships = pgTable(
  'contact_relationships',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    fromContactId: integer('from_contact_id')
      .references(() => contacts.id, { onDelete: 'cascade' })
      .notNull(),
    toContactId: integer('to_contact_id')
      .references(() => contacts.id, { onDelete: 'cascade' })
      .notNull(),
    relationshipType: text('relationship_type').notNull(),
    // 'reports_to' | 'works_with' | 'influences' | 'sponsors' | 'blocks'  (directed: from -> to)
    notes: text('notes'),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_contact_relationships_edge').on(
      t.tenantId,
      t.fromContactId,
      t.toContactId,
      t.relationshipType
    ),
    index('idx_contact_relationships_account').on(t.tenantId, t.accountId),
    check('chk_contact_relationships_no_self', sql`${t.fromContactId} <> ${t.toContactId}`),
  ]
);

// ============================================================================
// 3. LEADS & OPPORTUNITIES (PIPELINE)
// ============================================================================

export const leads = pgTable(
  'leads',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    organisationId: integer('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    companyName: text('company_name').notNull(),
    email: text('email'),
    phone: text('phone'),
    source: text('source').notNull().default('manual'),
    // 'manual' | 'csv' | 'web_form' | 'api' | 'referral' | 'campaign' | 'email' | 'sales_agent_iq'
    campaign: text('campaign'),
    status: text('status').notNull().default('new'), // 'new' | 'contacted' | 'qualified' | 'unqualified' | 'converted'
    fitScore: integer('fit_score').notNull().default(65),
    buyingIntent: text('buying_intent').notNull().default('medium'), // 'high' | 'medium' | 'low'
    budgetIndicator: text('budget_indicator'),
    authority: text('authority'),
    requirements: text('requirements'),
    timeline: text('timeline'),
    aiQualificationNotes: text('ai_qualification_notes'),
    convertedAccountId: integer('converted_account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_leads_tenant').on(t.tenantId),
    index('idx_leads_tenant_status').on(t.tenantId, t.status),
  ]
);

export const opportunities = pgTable(
  'opportunities',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    organisationId: integer('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    primaryContactId: integer('primary_contact_id').references(() => contacts.id, {
      onDelete: 'set null',
    }),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    stage: text('stage').notNull().default('discovery'),
    // 'discovery' | 'qualification' | 'proposal' | 'negotiation' | 'closed_won' | 'closed_lost'
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull().default('0'),
    currency: text('currency').notNull().default('INR'),
    probability: integer('probability').notNull().default(25),
    expectedCloseDate: text('expected_close_date'), // YYYY-MM-DD
    products: jsonb('products').$type<string[]>().notNull().default([]),
    competitors: jsonb('competitors').$type<string[]>().notNull().default([]),
    riskLevel: text('risk_level').notNull().default('low'), // 'low' | 'medium' | 'high'
    riskReason: text('risk_reason'),
    nextBestAction: text('next_best_action'),
    status: text('status').notNull().default('open'), // 'open' | 'won' | 'lost'
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_opportunities_tenant').on(t.tenantId),
    index('idx_opportunities_account').on(t.accountId),
    index('idx_opportunities_tenant_stage').on(t.tenantId, t.stage),
  ]
);

// ============================================================================
// 4. INTERACTIONS, ACTIVITIES, COMMITMENTS, TASKS & CUSTOMER MEMORY
// ============================================================================

export const interactions = pgTable(
  'interactions',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    contactId: integer('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    opportunityId: integer('opportunity_id').references(() => opportunities.id, {
      onDelete: 'set null',
    }),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    channel: text('channel').notNull().default('meeting'),
    // 'call' | 'transcript' | 'meeting' | 'email' | 'message' | 'note' | 'document' | 'sales_agent_iq'
    subject: text('subject').notNull(),
    rawContent: text('raw_content').notNull(),
    originalLanguage: text('original_language').notNull().default('en'),
    sentiment: text('sentiment').notNull().default('neutral'), // 'positive' | 'neutral' | 'cautious' | 'negative'
    extractedSummary: text('extracted_summary'),
    extractedSignals: jsonb('extracted_signals')
      .$type<{
        requirements?: string[];
        objections?: string[];
        competitors?: string[];
        promises?: string[];
        nextSteps?: string[];
      }>()
      .default({}),
    provenanceSource: text('provenance_source').notNull().default('Manual Entry'),
    consentVerified: boolean('consent_verified').notNull().default(true),
    occurredAt: timestamp('occurred_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_interactions_tenant').on(t.tenantId),
    index('idx_interactions_account').on(t.accountId),
    index('idx_interactions_tenant_account_occurred').on(t.tenantId, t.accountId, t.occurredAt),
  ]
);

export const commitments = pgTable(
  'commitments',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    contactId: integer('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    opportunityId: integer('opportunity_id').references(() => opportunities.id, {
      onDelete: 'set null',
    }),
    interactionId: integer('interaction_id').references(() => interactions.id, {
      onDelete: 'set null',
    }),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    promisedBy: text('promised_by').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    status: text('status').notNull().default('open'),
    // 'proposed' (AI-extracted, awaiting review) | 'open' | 'at_risk' | 'overdue' | 'completed' | 'cancelled'
    source: text('source').notNull().default('manual'), // 'manual' | 'ai_extraction' | 'copilot'
    sourceQuote: text('source_quote'),
    completionEvidence: text('completion_evidence'),
    cancelReason: text('cancel_reason'),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_commitments_tenant').on(t.tenantId),
    index('idx_commitments_account').on(t.accountId),
    index('idx_commitments_tenant_status').on(t.tenantId, t.status),
    index('idx_commitments_tenant_account_due').on(t.tenantId, t.accountId, t.dueDate),
  ]
);

export const tasks = pgTable(
  'tasks',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    contactId: integer('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    opportunityId: integer('opportunity_id').references(() => opportunities.id, {
      onDelete: 'set null',
    }),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    assigneeUserId: integer('assignee_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    description: text('description'),
    priority: text('priority').notNull().default('medium'), // 'low' | 'medium' | 'high' | 'urgent'
    status: text('status').notNull().default('todo'), // 'todo' | 'in_progress' | 'done'
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_tasks_tenant').on(t.tenantId),
    index('idx_tasks_tenant_status').on(t.tenantId, t.status),
  ]
);

export const customerMemories = pgTable(
  'customer_memories',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    interactionId: integer('interaction_id').references(() => interactions.id, {
      onDelete: 'set null',
    }),
    memoryType: text('memory_type').notNull().default('verified_fact'),
    // 'verified_fact' | 'ai_inference' | 'user_opinion' | 'historical'
    category: text('category').notNull().default('requirement'),
    // 'requirement' | 'preference' | 'objection' | 'agreement' | 'buying_signal' | 'risk'
    content: text('content').notNull(),
    sourceRef: text('source_ref').notNull(),
    confidence: integer('confidence').notNull().default(90), // 0-100
    verified: boolean('verified').notNull().default(false),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_memories_tenant').on(t.tenantId),
    index('idx_memories_account').on(t.accountId),
  ]
);

// ============================================================================
// 5. WORKFLOWS, INTEGRATIONS, ECOSYSTEM MAPPINGS & AUDIT GOVERNANCE
// ============================================================================

export const workflows = pgTable(
  'workflows',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    triggerEvent: text('trigger_event').notNull(),
    actionType: text('action_type').notNull(),
    requiresApproval: boolean('requires_approval').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    executionCount: integer('execution_count').notNull().default(0),
    lastRunAt: timestamp('last_run_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_workflows_tenant').on(t.tenantId)]
);

export const integrations = pgTable(
  'integrations',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    productKey: text('product_key').notNull(),
    // 'erp_ops' | 'procure_iq' | 'revops_iq' | 'sales_agent_iq' | 'urbana' | 'webhooks'
    displayName: text('display_name').notNull(),
    category: text('category').notNull().default('mymark_ecosystem'), // 'mymark_ecosystem' | 'external'
    recordOwnership: text('record_ownership').notNull(),
    status: text('status').notNull().default('disconnected'), // 'connected' | 'disconnected' | 'configured'
    endpointUrl: text('endpoint_url'),
    subscribedEvents: jsonb('subscribed_events').$type<string[]>().notNull().default([]),
    lastSyncAt: timestamp('last_sync_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_integrations_tenant_key').on(t.tenantId, t.productKey),
    index('idx_integrations_tenant').on(t.tenantId),
  ]
);

export const externalRecordMappings = pgTable(
  'external_record_mappings',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    integrationId: integer('integration_id')
      .references(() => integrations.id, { onDelete: 'cascade' })
      .notNull(),
    localEntity: text('local_entity').notNull(), // 'account' | 'opportunity' | 'contact'
    localId: integer('local_id').notNull(),
    externalEntity: text('external_entity').notNull(),
    externalId: text('external_id').notNull(),
    syncStatus: text('sync_status').notNull().default('linked'),
    lastSyncedAt: timestamp('last_synced_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_ext_mappings_tenant').on(t.tenantId),
    // Real ERP links only (sample data uses other names): one ERP record per CRM record, and the reverse,
    // even when two people link at the same moment.
    uniqueIndex('uq_ext_mappings_erp_local')
      .on(t.tenantId, t.integrationId, t.localEntity, t.localId, t.externalEntity)
      .where(sql`${t.externalEntity} LIKE 'erpnext_%'`),
    uniqueIndex('uq_ext_mappings_erp_external')
      .on(t.tenantId, t.integrationId, t.externalEntity, t.externalId)
      .where(sql`${t.externalEntity} LIKE 'erpnext_%'`),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: integer('entity_id'),
    summary: text('summary').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_audit_logs_tenant').on(t.tenantId),
    index('idx_audit_logs_tenant_entity').on(t.tenantId, t.entityType, t.entityId),
  ]
);

export const aiExecutionLogs = pgTable(
  'ai_execution_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    feature: text('feature').notNull(), // 'executive_briefing' | 'copilot_query' | 'interaction_extract' | 'lead_qualify'
    model: text('model').notNull(),
    status: text('status').notNull(), // 'success' | 'fallback' | 'error'
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_ai_logs_tenant').on(t.tenantId)]
);
