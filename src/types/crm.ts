export type CommercialMode = 'standalone' | 'ecosystem';
export type UxMode = 'smb' | 'enterprise';

export interface WorkspaceBootstrap {
  needsOnboarding: boolean;
  user: {
    id: number;
    uid: string;
    email: string;
    fullName: string;
    avatarUrl: string | null;
    roleName: string;
    roleSlug: string;
    permissions: string[];
  };
  tenant: {
    id: number;
    name: string;
    slug: string;
    commercialMode: CommercialMode;
    uxMode: UxMode;
    currency: string;
    defaultLanguage: string;
  } | null;
  organisation: {
    id: number;
    name: string;
    businessUnit: string;
    territory: string;
    industry: string | null;
    country: string | null;
  } | null;
  subscription: {
    planCode: string;
    planName: string;
    commercialMode: string;
    status: string;
    billingCycle: string;
  } | null;
  entitlements: Array<{
    id: number;
    featureKey: string;
    label: string;
    limitValue: number | null;
    usedValue: number;
    enabled: boolean;
  }>;
}

export interface DashboardSummary {
  metrics: {
    totalAccounts: number;
    activeCustomers: number;
    atRiskAccounts: number;
    newLeads: number;
    qualifiedLeads: number;
    activeOpportunities: number;
    pipelineValue: number;
    wonRevenue: number;
    followUpsDue: number;
    overdueTasks: number;
    openCommitments: number;
    overdueCommitments: number;
    proposedCommitments: number;
    commitmentCompletionRate: number;
    avgHealthScore: number;
  };
  atRiskAccountsList: AccountRecord[];
  urgentCommitments: CommitmentRecord[];
  upcomingTasks: TaskRecord[];
  pipelineByStage: Array<{
    stage: string;
    count: number;
    value: number;
  }>;
  recentInteractions: InteractionRecord[];
}

export interface AccountRecord {
  id: number;
  name: string;
  accountType: 'company' | 'individual';
  industry: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  country: string | null;
  annualRevenue: string | null;
  employeeCount: number | null;
  status: 'active' | 'prospect' | 'at_risk' | 'churned';
  healthScore: number;
  territory: string | null;
  preferredLanguage: string;
  productsUsed: string[];
  customFields: Record<string, string>;
  lastInteractionAt: string | null;
  createdAt: string;
  openOpportunityValue?: number;
  openOpportunitiesCount?: number;
  openCommitmentsCount?: number;
  contactsCount?: number;
}

export interface ContactRecord {
  id: number;
  accountId: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  department: string | null;
  relationshipRole:
    | 'decision_maker'
    | 'influencer'
    | 'buyer'
    | 'approver'
    | 'champion'
    | 'detractor'
    | 'stakeholder';
  influenceLevel: 'high' | 'medium' | 'low';
  sentiment: 'positive' | 'neutral' | 'cautious' | 'negative';
  preferredLanguage: string;
  isPrimary: boolean;
  relationshipStrength: 'strong' | 'moderate' | 'weak' | 'unknown';
  notes: string | null;
}

export interface StakeholderRecord extends ContactRecord {
  interactionCount: number;
  lastInteractionAt: string | null;
}

export type RelationshipType = 'reports_to' | 'works_with' | 'influences' | 'sponsors' | 'blocks';

export interface ContactRelationshipRecord {
  id: number;
  accountId: number;
  fromContactId: number;
  toContactId: number;
  relationshipType: RelationshipType;
  notes: string | null;
  createdAt: string;
}

export interface WorkspaceUser {
  id: number;
  fullName: string;
  email: string;
  status: string;
}

export type TimelineKind = 'interaction' | 'commitment' | 'task' | 'opportunity' | 'memory';

export interface TimelineItem {
  key: string;
  kind: TimelineKind;
  event: 'logged' | 'created' | 'proposed' | 'completed' | 'cancelled' | 'stage_changed' | 'recorded';
  recordId: number;
  occurredAt: string;
  title: string;
  body: string | null;
  source: string;
  actor: string | null;
  contactId: number | null;
  opportunityId: number | null;
  status: string | null;
  meta: Record<string, string | number | boolean | null>;
}

export interface TimelineResponse {
  accountId: number;
  total: number;
  truncated: boolean;
  items: TimelineItem[];
}

export interface LeadRecord {
  id: number;
  firstName: string;
  lastName: string;
  companyName: string;
  email: string | null;
  phone: string | null;
  source: string;
  campaign: string | null;
  status: 'new' | 'contacted' | 'qualified' | 'unqualified' | 'converted';
  fitScore: number;
  buyingIntent: 'high' | 'medium' | 'low';
  budgetIndicator: string | null;
  authority: string | null;
  requirements: string | null;
  timeline: string | null;
  aiQualificationNotes: string | null;
  convertedAccountId: number | null;
  createdAt: string;
}

export interface OpportunityRecord {
  id: number;
  accountId: number;
  accountName?: string;
  primaryContactId: number | null;
  name: string;
  stage: 'discovery' | 'qualification' | 'proposal' | 'negotiation' | 'closed_won' | 'closed_lost';
  amount: string;
  currency: string;
  probability: number;
  expectedCloseDate: string | null;
  products: string[];
  competitors: string[];
  riskLevel: 'low' | 'medium' | 'high';
  riskReason: string | null;
  nextBestAction: string | null;
  status: 'open' | 'won' | 'lost';
  createdAt: string;
}

export interface InteractionRecord {
  id: number;
  accountId: number;
  accountName?: string;
  contactId: number | null;
  opportunityId: number | null;
  channel: string;
  subject: string;
  rawContent: string;
  originalLanguage: string;
  sentiment: 'positive' | 'neutral' | 'cautious' | 'negative';
  extractedSummary: string | null;
  extractedSignals: {
    requirements?: string[];
    objections?: string[];
    competitors?: string[];
    promises?: string[];
    nextSteps?: string[];
  } | null;
  provenanceSource: string;
  consentVerified: boolean;
  occurredAt: string;
}

export interface CommitmentRecord {
  id: number;
  accountId: number;
  accountName?: string;
  contactId: number | null;
  opportunityId: number | null;
  interactionId: number | null;
  ownerUserId: number | null;
  ownerName?: string | null;
  promisedBy: string;
  title: string;
  description: string | null;
  dueDate: string;
  /** 'proposed' = AI-extracted, awaiting human review */
  status: 'proposed' | 'open' | 'at_risk' | 'overdue' | 'completed' | 'cancelled';
  source: 'manual' | 'ai_extraction' | 'copilot';
  sourceQuote: string | null;
  completionEvidence: string | null;
  cancelReason: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface TaskRecord {
  id: number;
  accountId: number | null;
  accountName?: string | null;
  opportunityId: number | null;
  leadId: number | null;
  title: string;
  description: string | null;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'todo' | 'in_progress' | 'done';
  dueDate: string;
  completedAt: string | null;
  createdAt: string;
}

export interface MemoryRecord {
  id: number;
  accountId: number;
  interactionId: number | null;
  memoryType: 'verified_fact' | 'ai_inference' | 'user_opinion' | 'historical';
  category: string;
  content: string;
  sourceRef: string;
  confidence: number;
  verified: boolean;
  createdAt: string;
}

export interface AccountDetail360 {
  account: AccountRecord;
  contacts: ContactRecord[];
  opportunities: OpportunityRecord[];
  interactions: InteractionRecord[];
  commitments: CommitmentRecord[];
  tasks: TaskRecord[];
  memories: MemoryRecord[];
  externalMappings: Array<{
    id: number;
    productKey: string;
    displayName: string;
    externalEntity: string;
    externalId: string;
    syncStatus: string;
    lastSyncedAt: string;
  }>;
}

export interface WorkflowRecord {
  id: number;
  name: string;
  description: string;
  triggerEvent: string;
  actionType: string;
  requiresApproval: boolean;
  isActive: boolean;
  executionCount: number;
  lastRunAt: string | null;
}

export interface IntegrationRecord {
  id: number;
  productKey: string;
  displayName: string;
  category: string;
  recordOwnership: string;
  status: 'connected' | 'disconnected' | 'configured';
  endpointUrl: string | null;
  subscribedEvents: string[];
  lastSyncAt: string | null;
}

export interface AuditLogRecord {
  id: number;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: number | null;
  summary: string;
  createdAt: string;
}

export interface AiBriefingResult {
  headline: string;
  generatedAt: string;
  source: 'gemini' | 'deterministic';
  priorities: Array<{
    title: string;
    category: 'commitment' | 'risk' | 'opportunity' | 'follow_up';
    urgency: 'high' | 'medium' | 'low';
    evidence: string;
    recommendedAction: string;
    accountId?: number;
  }>;
}

export interface CopilotResponse {
  answer: string;
  source: 'gemini' | 'deterministic';
  citations: Array<{
    entityType: 'account' | 'opportunity' | 'commitment' | 'lead' | 'interaction';
    entityId: number;
    label: string;
    snippet: string;
  }>;
  proposedAction?: {
    type: 'create_task' | 'create_commitment';
    title: string;
    dueDate: string;
    priority: 'medium' | 'high';
    accountId?: number;
    accountName?: string;
    rationale: string;
  } | null;
}

// ---------------------------------------------------------------------------
// R1.4 — Workspace members & invitations (docs/api/workspace-invitations.md)
// ---------------------------------------------------------------------------
export type InvitableRoleSlug = 'admin' | 'manager' | 'rep' | 'viewer';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface WorkspaceMember {
  id: number;
  fullName: string;
  email: string;
  status: string;
  lastLoginAt: string | null;
  joinedAt: string;
  roleSlug: string | null;
  roleName: string | null;
  isYou: boolean;
}

export interface WorkspaceInvitation {
  id: number;
  email: string;
  roleSlug: string;
  roleName: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  lastSentAt: string;
  sendCount: number;
  invitedByName: string | null;
  acceptedAt: string | null;
  acceptedByName: string | null;
  revokedAt: string | null;
}

export interface InvitationPreview {
  workspaceName: string;
  roleName: string;
  invitedEmailHint: string;
  expiresAt: string;
  status: InvitationStatus;
}
