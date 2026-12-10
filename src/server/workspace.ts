import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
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

const SYSTEM_ROLES = [
  {
    name: 'Workspace Owner',
    slug: 'owner',
    permissions: [
      'accounts:read',
      'accounts:write',
      'leads:read',
      'leads:write',
      'opportunities:read',
      'opportunities:write',
      'opportunities:approve',
      'commitments:write',
      'workflows:manage',
      'integrations:manage',
      'governance:manage',
      'audit:read',
    ],
  },
  {
    name: 'Enterprise Admin',
    slug: 'admin',
    permissions: [
      'accounts:read',
      'accounts:write',
      'leads:read',
      'leads:write',
      'opportunities:read',
      'opportunities:write',
      'opportunities:approve',
      'commitments:write',
      'workflows:manage',
      'integrations:manage',
      'audit:read',
    ],
  },
  {
    name: 'Revenue Manager',
    slug: 'manager',
    permissions: [
      'accounts:read',
      'accounts:write',
      'leads:read',
      'leads:write',
      'opportunities:read',
      'opportunities:write',
      'opportunities:approve',
      'commitments:write',
    ],
  },
  {
    name: 'Account Executive',
    slug: 'rep',
    permissions: [
      'accounts:read',
      'accounts:write',
      'leads:read',
      'leads:write',
      'opportunities:read',
      'opportunities:write',
      'commitments:write',
    ],
  },
  {
    name: 'Read-Only Observer',
    slug: 'viewer',
    permissions: ['accounts:read', 'leads:read', 'opportunities:read'],
  },
];

export async function syncFirebaseUser(params: {
  uid: string;
  email: string;
  name?: string;
  picture?: string;
}) {
  try {
    const fullName = params.name?.trim() || params.email.split('@')[0] || 'MyMark User';
    const result = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: params.email,
        fullName,
        avatarUrl: params.picture ?? null,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: params.email,
          fullName,
          avatarUrl: params.picture ?? null,
          lastLoginAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to synchronize user profile.', { cause: error });
  }
}

export async function provisionTenantWorkspace(params: {
  userId: number;
  userEmail: string;
  userName: string;
  organisationName: string;
  industry: string;
  commercialMode: 'standalone' | 'ecosystem';
  uxMode: 'smb' | 'enterprise';
  currency: string;
  seedSampleData: boolean;
}) {
  const slugBase = params.organisationName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 32);
  const slug = `${slugBase || 'workspace'}-${Date.now().toString(36)}`;

  try {
    return await db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({
          name: params.organisationName.trim(),
          slug,
          commercialMode: params.commercialMode,
          uxMode: params.uxMode,
          currency: params.currency || 'INR',
          defaultLanguage: 'en',
        })
        .returning();

      const [org] = await tx
        .insert(organisations)
        .values({
          tenantId: tenant.id,
          name: params.organisationName.trim(),
          businessUnit: params.uxMode === 'enterprise' ? 'India Commercial BU' : 'Primary Operations',
          territory: 'India — National',
          industry: params.industry || 'B2B Services',
          country: 'India',
        })
        .returning();

      const [team] = await tx
        .insert(teams)
        .values({
          tenantId: tenant.id,
          organisationId: org.id,
          name: 'Revenue & Customer Success',
          territory: 'Pan-India',
        })
        .returning();

      const insertedRoles = await tx
        .insert(roles)
        .values(
          SYSTEM_ROLES.map((r) => ({
            tenantId: tenant.id,
            name: r.name,
            slug: r.slug,
            isSystem: true,
            permissions: r.permissions,
          }))
        )
        .returning();

      const ownerRole = insertedRoles.find((r) => r.slug === 'owner')!;

      await tx
        .update(users)
        .set({
          tenantId: tenant.id,
          organisationId: org.id,
          roleId: ownerRole.id,
          teamId: team.id,
        })
        .where(eq(users.id, params.userId));

      await tx.insert(subscriptions).values({
        tenantId: tenant.id,
        planCode:
          params.commercialMode === 'ecosystem' ? 'mymark_suite_enterprise' : 'crm_standalone_pro',
        planName:
          params.commercialMode === 'ecosystem'
            ? 'MyMark Ecosystem CRM Suite'
            : 'MyMark CRM Standalone Pro',
        commercialMode: params.commercialMode,
        status: 'active',
        billingCycle: 'annual',
        renewsAt: new Date(Date.now() + 365 * 86400000),
      });

      const isEnterprise = params.uxMode === 'enterprise';
      const isEcosystem = params.commercialMode === 'ecosystem';

      await tx.insert(entitlements).values([
        {
          tenantId: tenant.id,
          featureKey: 'users',
          label: 'Active Seats',
          limitValue: isEnterprise ? 250 : 25,
          usedValue: 1,
          enabled: true,
        },
        {
          tenantId: tenant.id,
          featureKey: 'ai_queries_monthly',
          label: 'AI Intelligence Credits / mo',
          limitValue: isEnterprise ? 10000 : 1500,
          usedValue: 0,
          enabled: true,
        },
        {
          tenantId: tenant.id,
          featureKey: 'workflows',
          label: 'Active Workflow Automations',
          limitValue: isEnterprise ? 100 : 15,
          usedValue: 3,
          enabled: true,
        },
        {
          tenantId: tenant.id,
          featureKey: 'ecosystem_connectors',
          label: 'MyMark Ecosystem Connectors',
          limitValue: isEcosystem ? 5 : 0,
          usedValue: isEcosystem ? 2 : 0,
          enabled: isEcosystem,
        },
        {
          tenantId: tenant.id,
          featureKey: 'enterprise_governance',
          label: 'Multi-BU, Territories & Audit Governance',
          limitValue: null,
          usedValue: 0,
          enabled: isEnterprise,
        },
        {
          tenantId: tenant.id,
          featureKey: 'api_webhooks',
          label: 'REST API & Outbound Webhooks',
          limitValue: isEnterprise ? 50 : 10,
          usedValue: 0,
          enabled: true,
        },
      ]);

      const insertedIntegrations = await tx
        .insert(integrations)
        .values([
          {
            tenantId: tenant.id,
            productKey: 'erp_ops',
            displayName: 'MyMark ERP Ops',
            category: 'mymark_ecosystem',
            recordOwnership: 'Owns invoices, orders, fulfillment, and operational ledger records.',
            status: isEcosystem ? 'configured' : 'disconnected',
            endpointUrl: isEcosystem ? 'https://api.mymark.internal/erp-ops/v1' : null,
            subscribedEvents: ['customer.created', 'opportunity.won'],
          },
          {
            tenantId: tenant.id,
            productKey: 'procure_iq',
            displayName: 'MyMark ProcureIQ',
            category: 'mymark_ecosystem',
            recordOwnership: 'Owns procurement workflows, RFQs, and supplier qualification records.',
            status: 'disconnected',
            subscribedEvents: ['customer.updated', 'commitment.created'],
          },
          {
            tenantId: tenant.id,
            productKey: 'revops_iq',
            displayName: 'MyMark RevOps IQ',
            category: 'mymark_ecosystem',
            recordOwnership: 'Owns advanced multi-touch revenue analytics and cohort forecasting.',
            status: isEcosystem ? 'configured' : 'disconnected',
            endpointUrl: isEcosystem ? 'https://api.mymark.internal/revops-iq/v1' : null,
            subscribedEvents: ['lead.qualified', 'opportunity.created', 'opportunity.won'],
          },
          {
            tenantId: tenant.id,
            productKey: 'sales_agent_iq',
            displayName: 'MyMark Sales Agent IQ',
            category: 'mymark_ecosystem',
            recordOwnership: 'Owns conversational AI agent sessions and interaction intelligence.',
            status: 'disconnected',
            subscribedEvents: ['interaction.received', 'lead.qualified'],
          },
          {
            tenantId: tenant.id,
            productKey: 'urbana',
            displayName: 'Urbana Governance',
            category: 'mymark_ecosystem',
            recordOwnership: 'Owns residential governance, association committees, and society records.',
            status: 'disconnected',
            subscribedEvents: ['customer.created', 'account.risk_detected'],
          },
          {
            tenantId: tenant.id,
            productKey: 'webhooks',
            displayName: 'External Event Webhooks',
            category: 'external',
            recordOwnership: 'Publishes signed v1 CRM domain events to authorised external endpoints.',
            status: 'disconnected',
            subscribedEvents: ['customer.created', 'opportunity.won', 'commitment.overdue'],
          },
        ])
        .returning();

      await tx.insert(workflows).values([
        {
          tenantId: tenant.id,
          name: 'Overdue Commitment Escalation',
          description: 'Creates an urgent follow-up task and alerts account owner when a customer commitment passes due date.',
          triggerEvent: 'commitment.overdue',
          actionType: 'create_task_and_notify',
          requiresApproval: false,
          isActive: true,
          executionCount: 0,
        },
        {
          tenantId: tenant.id,
          name: 'High-Intent Lead Fast-Track',
          description: 'Assigns SLA task within 4 hours when a newly captured lead scores >= 80 fit with high buying intent.',
          triggerEvent: 'lead.qualified',
          actionType: 'create_task',
          requiresApproval: false,
          isActive: true,
          executionCount: 0,
        },
        {
          tenantId: tenant.id,
          name: 'At-Risk Executive Approval Draft',
          description: 'Prepares a retention outreach draft for manager approval when interaction sentiment deteriorates.',
          triggerEvent: 'account.risk_detected',
          actionType: 'request_approval_draft',
          requiresApproval: true,
          isActive: true,
          executionCount: 0,
        },
      ]);

      if (params.seedSampleData) {
        await seedInitialCrmData(tx, {
          tenantId: tenant.id,
          orgId: org.id,
          userId: params.userId,
          userName: params.userName,
          currency: params.currency || 'INR',
          erpIntegrationId: insertedIntegrations.find((i) => i.productKey === 'erp_ops')?.id,
          isEcosystem,
        });
      }

      await tx.insert(auditLogs).values({
        tenantId: tenant.id,
        actorUserId: params.userId,
        actorEmail: params.userEmail,
        action: 'workspace.provisioned',
        entityType: 'tenant',
        entityId: tenant.id,
        summary: `Provisioned ${params.organisationName} (${params.commercialMode} / ${params.uxMode.toUpperCase()} mode).`,
      });

      return tenant;
    });
  } catch (error) {
    console.error('Failed to provision tenant workspace:', error);
    throw new Error('Failed to create workspace. Please try again.', { cause: error });
  }
}

async function seedInitialCrmData(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ctx: {
    tenantId: number;
    orgId: number;
    userId: number;
    userName: string;
    currency: string;
    erpIntegrationId?: number;
    isEcosystem: boolean;
  }
) {
  const daysFromNow = (offset: number) =>
    new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const dateAgo = (days: number) => new Date(Date.now() - days * 86400000);

  const insertedAccounts = await tx
    .insert(accounts)
    .values([
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        ownerUserId: ctx.userId,
        name: 'Deccan Precision Manufacturing',
        accountType: 'company',
        industry: 'Industrial Manufacturing',
        website: 'https://deccanprecision.in',
        phone: '+91 40 2318 4400',
        email: 'procurement@deccanprecision.in',
        city: 'Hyderabad',
        country: 'India',
        annualRevenue: '185000000',
        employeeCount: 420,
        status: 'active',
        healthScore: 86,
        territory: 'South India',
        preferredLanguage: 'te',
        productsUsed: ['Core Platform', 'Field Service Module'],
        lastInteractionAt: dateAgo(2),
      },
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        ownerUserId: ctx.userId,
        name: 'Kaveri Logistics & Cold Chain',
        accountType: 'company',
        industry: 'Supply Chain & Logistics',
        website: 'https://kaverilogistics.in',
        phone: '+91 80 4192 8810',
        email: 'ops@kaverilogistics.in',
        city: 'Bengaluru',
        country: 'India',
        annualRevenue: '94000000',
        employeeCount: 215,
        status: 'at_risk',
        healthScore: 48,
        territory: 'South India',
        preferredLanguage: 'kn',
        productsUsed: ['Fleet Operations'],
        lastInteractionAt: dateAgo(19),
      },
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        ownerUserId: ctx.userId,
        name: 'Aarav Healthcare Diagnostics',
        accountType: 'company',
        industry: 'Healthcare & Diagnostics',
        website: 'https://aaravdiagnostics.com',
        phone: '+91 22 6188 7300',
        email: 'it@aaravdiagnostics.com',
        city: 'Mumbai',
        country: 'India',
        annualRevenue: '310000000',
        employeeCount: 780,
        status: 'active',
        healthScore: 91,
        territory: 'West India',
        preferredLanguage: 'hi',
        productsUsed: ['Enterprise Analytics', 'Compliance Suite'],
        lastInteractionAt: dateAgo(1),
      },
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        ownerUserId: ctx.userId,
        name: 'Coromandel Solar Infrastructures',
        accountType: 'company',
        industry: 'Renewable Energy',
        website: 'https://coromandelsolar.in',
        phone: '+91 44 2815 9920',
        email: 'projects@coromandelsolar.in',
        city: 'Chennai',
        country: 'India',
        annualRevenue: '142000000',
        employeeCount: 310,
        status: 'prospect',
        healthScore: 74,
        territory: 'South India',
        preferredLanguage: 'ta',
        productsUsed: [],
        lastInteractionAt: dateAgo(5),
      },
    ])
    .returning();

  const [deccan, kaveri, aarav, coromandel] = insertedAccounts;

  const insertedContacts = await tx
    .insert(contacts)
    .values([
      {
        tenantId: ctx.tenantId,
        accountId: deccan.id,
        firstName: 'Srinivas',
        lastName: 'Reddy',
        email: 'srinivas.reddy@deccanprecision.in',
        phone: '+91 98480 41290',
        jobTitle: 'VP Operations',
        department: 'Operations',
        relationshipRole: 'decision_maker',
        influenceLevel: 'high',
        sentiment: 'positive',
        preferredLanguage: 'te',
        isPrimary: true,
        notes: 'Prefers concise ROI summaries in Telugu/English before board review.',
      },
      {
        tenantId: ctx.tenantId,
        accountId: deccan.id,
        firstName: 'Ananya',
        lastName: 'Kulkarni',
        email: 'ananya.k@deccanprecision.in',
        phone: '+91 98480 65120',
        jobTitle: 'Head of Digital Systems',
        department: 'IT',
        relationshipRole: 'champion',
        influenceLevel: 'high',
        sentiment: 'positive',
        preferredLanguage: 'en',
        isPrimary: false,
      },
      {
        tenantId: ctx.tenantId,
        accountId: kaveri.id,
        firstName: 'Karthik',
        lastName: 'Narayanan',
        email: 'karthik.n@kaverilogistics.in',
        phone: '+91 99001 34822',
        jobTitle: 'Chief Operating Officer',
        department: 'Executive',
        relationshipRole: 'approver',
        influenceLevel: 'high',
        sentiment: 'cautious',
        preferredLanguage: 'en',
        isPrimary: true,
        notes: 'Escalated onboarding turnaround delay last month; needs SLA guarantee.',
      },
      {
        tenantId: ctx.tenantId,
        accountId: aarav.id,
        firstName: 'Meera',
        lastName: 'Deshmukh',
        email: 'meera.deshmukh@aaravdiagnostics.com',
        phone: '+91 98201 77410',
        jobTitle: 'Chief Commercial Officer',
        department: 'Commercial',
        relationshipRole: 'decision_maker',
        influenceLevel: 'high',
        sentiment: 'positive',
        preferredLanguage: 'hi',
        isPrimary: true,
      },
      {
        tenantId: ctx.tenantId,
        accountId: coromandel.id,
        firstName: 'Vignesh',
        lastName: 'Subramanian',
        email: 'vignesh.s@coromandelsolar.in',
        phone: '+91 98400 91834',
        jobTitle: 'Director of Procurement',
        department: 'Procurement',
        relationshipRole: 'buyer',
        influenceLevel: 'high',
        sentiment: 'neutral',
        preferredLanguage: 'ta',
        isPrimary: true,
      },
    ])
    .returning();

  const [srinivas, , karthik, meera, vignesh] = insertedContacts;

  const insertedOpps = await tx
    .insert(opportunities)
    .values([
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        accountId: deccan.id,
        primaryContactId: srinivas.id,
        ownerUserId: ctx.userId,
        name: 'Deccan Multi-Plant Rollout (3 Facilities)',
        stage: 'negotiation',
        amount: '2450000',
        currency: ctx.currency,
        probability: 75,
        expectedCloseDate: daysFromNow(14),
        products: ['Enterprise License', 'ERP Connector'],
        competitors: ['Legacy Suite'],
        riskLevel: 'low',
        riskReason: null,
        nextBestAction: 'Send finalized commercial addendum and GST schedule to Srinivas Reddy.',
        status: 'open',
      },
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        accountId: kaveri.id,
        primaryContactId: karthik.id,
        ownerUserId: ctx.userId,
        name: 'Kaveri Annual Renewal + Cold-Chain Telemetry',
        stage: 'proposal',
        amount: '1680000',
        currency: ctx.currency,
        probability: 45,
        expectedCloseDate: daysFromNow(9),
        products: ['Fleet Operations', 'Cold-Chain SLA Pack'],
        competitors: ['Regional FleetVendor'],
        riskLevel: 'high',
        riskReason: 'Overdue SLA root-cause report; executive sentiment cautious.',
        nextBestAction: 'Deliver written SLA remediation report before renewal review.',
        status: 'open',
      },
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        accountId: aarav.id,
        primaryContactId: meera.id,
        ownerUserId: ctx.userId,
        name: 'Aarav West Zone Lab Expansion (18 Clinics)',
        stage: 'qualification',
        amount: '3800000',
        currency: ctx.currency,
        probability: 55,
        expectedCloseDate: daysFromNow(32),
        products: ['Enterprise Analytics', 'AI Copilot Seats'],
        competitors: ['GlobalCRM Inc'],
        riskLevel: 'medium',
        riskReason: 'Requires InfoSec sign-off on data retention policy.',
        nextBestAction: 'Share SOC-aligned tenant isolation architecture brief with InfoSec.',
        status: 'open',
      },
      {
        tenantId: ctx.tenantId,
        organisationId: ctx.orgId,
        accountId: coromandel.id,
        primaryContactId: vignesh.id,
        ownerUserId: ctx.userId,
        name: 'Coromandel EPC Deal Desk Deployment',
        stage: 'discovery',
        amount: '1250000',
        currency: ctx.currency,
        probability: 30,
        expectedCloseDate: daysFromNow(45),
        products: ['Standalone Pro CRM'],
        competitors: ['Spreadsheet Workflow'],
        riskLevel: 'low',
        nextBestAction: 'Run Tamil + English pilot walkthrough with regional project managers.',
        status: 'open',
      },
    ])
    .returning();

  const [deccanOpp, kaveriOpp, aaravOpp] = insertedOpps;

  await tx.insert(leads).values([
    {
      tenantId: ctx.tenantId,
      organisationId: ctx.orgId,
      ownerUserId: ctx.userId,
      firstName: 'Rohan',
      lastName: 'Malhotra',
      companyName: 'Indus MedTech Devices',
      email: 'rohan@indusmedtech.in',
      phone: '+91 98111 45209',
      source: 'web_form',
      campaign: 'Q4 Enterprise Search',
      status: 'qualified',
      fitScore: 89,
      buyingIntent: 'high',
      budgetIndicator: '₹18L–₹25L approved for Q1',
      authority: 'VP Commercial Operations',
      requirements: 'Unified hospital account 360 + distributor commitment tracking.',
      timeline: 'Go-live within 45 days',
      aiQualificationNotes: 'High commercial fit with defined Q1 budget and executive sponsor.',
    },
    {
      tenantId: ctx.tenantId,
      organisationId: ctx.orgId,
      ownerUserId: ctx.userId,
      firstName: 'Divya',
      lastName: 'Menon',
      companyName: 'Malabar Agro Exports',
      email: 'divya.menon@malabaragro.com',
      phone: '+91 98470 22190',
      source: 'referral',
      campaign: 'Partner Network',
      status: 'new',
      fitScore: 76,
      buyingIntent: 'medium',
      budgetIndicator: 'Evaluating annual subscription',
      authority: 'Export Director',
      requirements: 'Track multi-currency buyer orders and multilingual WhatsApp follow-ups.',
      timeline: 'Next quarter',
    },
    {
      tenantId: ctx.tenantId,
      organisationId: ctx.orgId,
      ownerUserId: ctx.userId,
      firstName: 'Prakash',
      lastName: 'Joshi',
      companyName: 'Sahyadri Urban Infra',
      email: 'pjoshi@sahyadriinfra.in',
      phone: '+91 98220 71845',
      source: 'sales_agent_iq',
      campaign: 'Inbound Discovery',
      status: 'contacted',
      fitScore: 82,
      buyingIntent: 'high',
      budgetIndicator: 'Board-approved digitization mandate',
      authority: 'Managing Director',
      requirements: 'CRM connected with society governance and vendor milestones.',
      timeline: 'Immediate pilot',
    },
  ]);

  const insertedInteractions = await tx
    .insert(interactions)
    .values([
      {
        tenantId: ctx.tenantId,
        accountId: deccan.id,
        contactId: srinivas.id,
        opportunityId: deccanOpp.id,
        ownerUserId: ctx.userId,
        channel: 'meeting',
        subject: 'Hyderabad Plant-3 Commercial & GST Review',
        rawContent:
          'Srinivas Reddy confirmed technical approval for all 3 plants. Requested revised GST billing split per plant and promised sign-off by Friday if we send the addendum by tomorrow evening.',
        originalLanguage: 'en',
        sentiment: 'positive',
        extractedSummary:
          'Technical sign-off achieved across 3 plants; closing contingent on plant-wise GST commercial addendum.',
        extractedSignals: {
          requirements: ['Plant-wise GST invoicing structure', 'ERP connector rollout timeline'],
          objections: [],
          competitors: ['Legacy Suite'],
          promises: ['Send plant-wise GST commercial addendum by tomorrow evening'],
          nextSteps: ['Finalize addendum with Finance and deliver to Srinivas Reddy'],
        },
        provenanceSource: 'Executive Meeting Notes',
        consentVerified: true,
        occurredAt: dateAgo(2),
      },
      {
        tenantId: ctx.tenantId,
        accountId: kaveri.id,
        contactId: karthik.id,
        opportunityId: kaveriOpp.id,
        ownerUserId: ctx.userId,
        channel: 'call',
        subject: 'Renewal Escalation — Cold-Chain Dispatch Delays',
        rawContent:
          'Karthik expressed frustration about two delayed dispatch alerts in Bengaluru depot. We promised to deliver a complete SLA root-cause report and uptime credit proposal before the renewal meeting.',
        originalLanguage: 'en',
        sentiment: 'cautious',
        extractedSummary:
          'Renewal at risk due to Bengaluru depot alert delays; COO requires written SLA root-cause analysis and credit terms.',
        extractedSignals: {
          requirements: ['99.9% dispatch alert SLA', 'Dedicated support escalation path'],
          objections: ['Recent alert latency at Bengaluru depot'],
          competitors: ['Regional FleetVendor'],
          promises: ['Deliver SLA root-cause report and uptime credit proposal'],
          nextSteps: ['Escalate to Engineering for root-cause report and send to COO'],
        },
        provenanceSource: 'Call Summary Record',
        consentVerified: true,
        occurredAt: dateAgo(6),
      },
      {
        tenantId: ctx.tenantId,
        accountId: aarav.id,
        contactId: meera.id,
        opportunityId: aaravOpp.id,
        ownerUserId: ctx.userId,
        channel: 'message',
        subject: 'Hinglish Check-in on West Zone Clinic Rollout',
        rawContent:
          'Meera: "Team ko demo bahut pasand aaya. Bas InfoSec security architecture document bhej dijiye so we can lock the 18 clinics expansion before month-end."',
        originalLanguage: 'hinglish',
        sentiment: 'positive',
        extractedSummary:
          'Strong positive feedback on demo; InfoSec architecture documentation is the final gate for the 18-clinic expansion.',
        extractedSignals: {
          requirements: ['InfoSec tenant isolation & retention documentation'],
          objections: [],
          competitors: ['GlobalCRM Inc'],
          promises: ['Send InfoSec security architecture document'],
          nextSteps: ['Deliver InfoSec packet to Meera Deshmukh'],
        },
        provenanceSource: 'Authorised WhatsApp Business Thread',
        consentVerified: true,
        occurredAt: dateAgo(1),
      },
    ])
    .returning();

  const [deccanInt, kaveriInt, aaravInt] = insertedInteractions;

  await tx.insert(commitments).values([
    {
      tenantId: ctx.tenantId,
      accountId: kaveri.id,
      contactId: karthik.id,
      opportunityId: kaveriOpp.id,
      interactionId: kaveriInt.id,
      ownerUserId: ctx.userId,
      promisedBy: ctx.userName,
      title: 'Deliver Bengaluru depot SLA root-cause report & uptime credit',
      description: 'Required by COO Karthik Narayanan prior to signing the annual renewal.',
      dueDate: daysFromNow(-2),
      status: 'overdue',
      sourceQuote:
        'We promised to deliver a complete SLA root-cause report and uptime credit proposal before the renewal meeting.',
    },
    {
      tenantId: ctx.tenantId,
      accountId: deccan.id,
      contactId: srinivas.id,
      opportunityId: deccanOpp.id,
      interactionId: deccanInt.id,
      ownerUserId: ctx.userId,
      promisedBy: ctx.userName,
      title: 'Send plant-wise GST commercial addendum for 3 facilities',
      description: 'Final commercial schedule for Hyderabad, Pune, and Vizag plants.',
      dueDate: daysFromNow(1),
      status: 'open',
      sourceQuote: 'Promised sign-off by Friday if we send the addendum by tomorrow evening.',
    },
    {
      tenantId: ctx.tenantId,
      accountId: aarav.id,
      contactId: meera.id,
      opportunityId: aaravOpp.id,
      interactionId: aaravInt.id,
      ownerUserId: ctx.userId,
      promisedBy: ctx.userName,
      title: 'Share InfoSec tenant isolation & data retention packet',
      description: 'Requested in Hinglish check-in for West Zone 18-clinic approval.',
      dueDate: daysFromNow(3),
      status: 'open',
      sourceQuote: 'Bas InfoSec security architecture document bhej dijiye so we can lock the 18 clinics expansion.',
    },
  ]);

  await tx.insert(tasks).values([
    {
      tenantId: ctx.tenantId,
      accountId: kaveri.id,
      opportunityId: kaveriOpp.id,
      assigneeUserId: ctx.userId,
      createdByUserId: ctx.userId,
      title: 'Call Karthik Narayanan with SLA remediation proposal',
      description: 'Walk through engineering fix and confirm renewal timeline.',
      priority: 'urgent',
      status: 'todo',
      dueDate: daysFromNow(-1),
    },
    {
      tenantId: ctx.tenantId,
      accountId: deccan.id,
      opportunityId: deccanOpp.id,
      assigneeUserId: ctx.userId,
      createdByUserId: ctx.userId,
      title: 'Verify GST billing split with Finance for Deccan addendum',
      priority: 'high',
      status: 'in_progress',
      dueDate: daysFromNow(0),
    },
    {
      tenantId: ctx.tenantId,
      accountId: aarav.id,
      opportunityId: aaravOpp.id,
      assigneeUserId: ctx.userId,
      createdByUserId: ctx.userId,
      title: 'Prepare West Zone 18-clinic implementation schedule',
      priority: 'medium',
      status: 'todo',
      dueDate: daysFromNow(4),
    },
  ]);

  await tx.insert(customerMemories).values([
    {
      tenantId: ctx.tenantId,
      accountId: deccan.id,
      interactionId: deccanInt.id,
      memoryType: 'verified_fact',
      category: 'requirement',
      content: 'Requires separate GST billing entities per manufacturing plant (Hyderabad, Pune, Vizag).',
      sourceRef: 'Hyderabad Plant-3 Commercial & GST Review',
      confidence: 98,
      verified: true,
      createdByUserId: ctx.userId,
    },
    {
      tenantId: ctx.tenantId,
      accountId: deccan.id,
      interactionId: deccanInt.id,
      memoryType: 'ai_inference',
      category: 'buying_signal',
      content: 'High likelihood of closing within 14 days once GST addendum is delivered; technical champion aligned.',
      sourceRef: 'AI Extraction · Hyderabad Plant-3 Review',
      confidence: 88,
      verified: false,
      createdByUserId: ctx.userId,
    },
    {
      tenantId: ctx.tenantId,
      accountId: kaveri.id,
      interactionId: kaveriInt.id,
      memoryType: 'verified_fact',
      category: 'risk',
      content: 'Renewal blocked pending written SLA root-cause report for Bengaluru cold-chain alert delays.',
      sourceRef: 'Renewal Escalation Call',
      confidence: 96,
      verified: true,
      createdByUserId: ctx.userId,
    },
    {
      tenantId: ctx.tenantId,
      accountId: aarav.id,
      interactionId: aaravInt.id,
      memoryType: 'verified_fact',
      category: 'preference',
      content: 'Primary sponsor Meera Deshmukh communicates in Hinglish over WhatsApp and prioritizes rapid InfoSec sign-off.',
      sourceRef: 'Authorised WhatsApp Business Thread',
      confidence: 94,
      verified: true,
      createdByUserId: ctx.userId,
    },
  ]);

  if (ctx.isEcosystem && ctx.erpIntegrationId) {
    await tx.insert(externalRecordMappings).values([
      {
        tenantId: ctx.tenantId,
        integrationId: ctx.erpIntegrationId,
        localEntity: 'account',
        localId: deccan.id,
        externalEntity: 'erp_customer',
        externalId: 'ERP-CUST-4082',
        syncStatus: 'linked',
      },
      {
        tenantId: ctx.tenantId,
        integrationId: ctx.erpIntegrationId,
        localEntity: 'account',
        localId: aarav.id,
        externalEntity: 'erp_customer',
        externalId: 'ERP-CUST-5190',
        syncStatus: 'linked',
      },
    ]);
  }
}
