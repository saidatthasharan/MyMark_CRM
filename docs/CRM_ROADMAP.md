# MyMark CRM — Roadmap

Each release lists user stories with acceptance criteria (AC), data/API changes, permission rules, tests and rollout notes. A feature is marked **Done** only when it is implemented and covered by automated tests end-to-end through the API. Status reflects branch `claude/customer-360-release-2`. The Release 2 screens were checked by hand in a browser against the sample workspace (owner and read-only viewer); there are no automated UI tests yet.

Status legend: **Done** · **Partial** · **Planned** · **Blocked**.

---

## Release 1 — Verify the foundation

| ID | Story | Status |
|---|---|---|
| R1.1 | As an admin, I need each role's permissions enforced by the server so a viewer cannot change data. | **Done** |
| R1.2 | As a user, linked records I attach (contact, opportunity) must belong to my workspace and to the same account. | **Done** |
| R1.3 | As a user, I cannot add activity to an archived account. | **Done** (all routes touched in this branch) |
| R1.4 | As an owner, I can invite teammates and assign them a role. | **Done** (branch `feat/workspace-invitations`, Issue #3; API in `docs/api/workspace-invitations.md`) |
| R1.5 | AI usage limits from entitlements are enforced. | Planned |
| R1.6 | Security headers (CSP, HSTS) and API rate limiting. | Done in code (`src/server/security.ts`); the CSP ships as report-only until checked in a browser with real Google sign-in, then `CRM_CSP_MODE=enforce`. Rate limits are per server process. |
| R1.7 | Audit events store before/after values for updates. | Planned |
| R1.8 | Project hygiene: README, package name, ESLint, CI running tests. | Partial (tests + test script added; CI not added — no CI config exists to extend) |

**R1.1 AC**: every `/api/v1` route except `bootstrap` and `onboarding` declares a permission; a role lacking it gets HTTP 403 `{ error, requiredPermission }`; covered by integration tests for a viewer.
**Permission map** (added this branch): `contacts:write`, `interactions:write`, `memories:write`, `tasks:write`, `workspace:manage` were added. Existing tenants receive them through migration `0001` (see ADR-0002).

---

## Release 2 — Customer 360 & Relationship Intelligence (this branch)

### R2.1 Unified customer timeline — **Done**
*As a sales rep, I open an account and see every touchpoint in one chronological list, so I know what happened last and who did it.*

AC:
1. Timeline merges interactions, commitments (created/completed/cancelled), tasks (created/completed), opportunities (created, stage changes from audit history) and customer-memory entries for the account.
2. Every item shows type, timestamp, source/provenance (e.g. "Call Summary Record", "AI extraction", "Manual entry", actor email) and links to the related contact/opportunity when present.
3. Newest first. Filters: item type (multi-select), contact, opportunity. Free-text search over title and body.
4. Only the caller's tenant's records appear; an account from another tenant returns 404.
5. Loading, empty, "no matches", error and retry states exist.

API: `GET /api/v1/accounts/:id/timeline?types=interaction,commitment&contactId=&opportunityId=&q=&limit=` (see `docs/api/customer-360.md`).

### R2.2 Stakeholder & relationship map — **Done**
*As an account manager, I map decision-makers and influencers and how they relate, so I know whom to engage.*

AC:
1. Stakeholders are grouped by buying role (decision maker, approver, champion, influencer, buyer, detractor, other).
2. Each stakeholder shows influence, sentiment, relationship strength (strong / moderate / weak / unknown) and engagement history (interaction count and last interaction date, computed from interactions).
3. Users with `contacts:write` can edit role, influence, sentiment, strength, title and notes.
4. Users can add directed relationships between two stakeholders of the **same account**: reports to, works with, influences, sponsors, blocks — with optional notes; and remove them.
5. Self-links, duplicates and cross-account/cross-tenant links are rejected (400/404/409).

Data: `contacts.relationship_strength` column; new `contact_relationships` table (ADR-0004).

### R2.3 Commitment ledger — **Done**
*As a rep or manager, I see every promise made to or by a customer with owner, due date, status, evidence and outcome.*

AC:
1. Ledger lists commitments for the account with owner, due date, linked contact/opportunity, status, source (manual / AI extraction / Copilot) and the source quote / originating interaction.
2. Overdue is derived: open or at-risk commitments past their due date display as overdue.
3. AI-extracted commitments start as **proposed** and do not count as open work until a user confirms (→ open) or dismisses (→ cancelled).
4. Completing requires completion notes; cancelling requires a reason. Both are stored and audited.
5. Users can change title, due date and owner (owner must be a user in the same workspace).
6. Filters: status; free-text search.

Data: `commitments.source`, `commitments.cancel_reason`; status `proposed` added.

### R2.4 Customer-level search — **Done** (via timeline search) · Global ⌘K search — existing, unchanged.

### Release 2 migration plan
- `drizzle/0000_baseline.sql` reproduces the pre-branch schema (for new databases).
- `drizzle/0001_customer360_release2.sql` is additive and idempotent (`IF NOT EXISTS`), safe on existing data: new nullable/defaulted columns, one new table, permission backfill for existing system roles.
- Existing databases created with `drizzle-kit push`: apply **only** `0001` (instructions in `docs/architecture/0003-committed-sql-migrations.md`).
- Rollback SQL is included as comments at the end of `0001`.

### Release 2 test plan (automated — `npm test`)
- Unit: timeline merge/filter/sort; permission checks; overdue derivation.
- Integration (real PostgreSQL): RBAC 403 for viewer on writes; cross-tenant 404 on account, timeline, relationships, commitments; cross-account link rejection; timeline contents and filters; relationship validation; commitment lifecycle (proposed → open → completed requires notes; cancel requires reason; owner must be a workspace user); AI extraction creates proposed commitments only.

### Remaining Release 2 items
- Document references on the timeline (needs `document_references` table) — moved to R4.
- Visual graph rendering of relationships (current UI is grouped cards + relationship list, which is accessible and responsive) — optional enhancement.
- Per-contact 360 page (contact detail currently lives inside the account 360).

---

## Release 3 — Guided selling and workflow/SLA engine — Planned

| ID | Story | Key AC |
|---|---|---|
| R3.1 | Admin configures pipelines and stages (name, order, default probability, exit criteria). | Existing opportunities migrate to a default pipeline mirroring today's 6 stages; no data loss. |
| R3.2 | Stage checklists and qualification frameworks (BANT, MEDDICC as templates, editable). | Moving a deal forward shows unmet checklist items; admin decides warn vs block. |
| R3.3 | Lead assignment rules (round-robin, territory, source) with explanation stored on the lead. | Each assignment records the matched rule. |
| R3.4 | Rules-based lead fit score with factor breakdown; labelled "rules-based". | Score explanation visible; no "predictive" label. |
| R3.5 | Lead dedup on email/phone/company. | Create warns with match; merge keeps history. |
| R3.6 | Workflow engine v1: triggers (record created/updated, time elapsed), conditions, actions (create task, notify, assign, request approval), delays. | Versioned definitions; execution log; idempotency key per (workflow version, event id); max depth to stop loops; retries with backoff; failures visible in UI. |
| R3.7 | SLA timers (e.g. new lead untouched 2h → alert/reassign). | Timer state persisted; survives restart. |

Data: `pipelines`, `pipeline_stages`, `stage_checklist_items`, `opportunity_checklist_state`, `assignment_rules`, `workflow_versions`, `workflow_executions`, `sla_timers`. A job runner is required (start with a Postgres-backed queue table + interval worker; no new infrastructure).

## Release 4 — Customer Memory & Conversation Intelligence — Planned

| ID | Story | Key AC |
|---|---|---|
| R4.1 | Review queue for AI-extracted facts, decisions, needs, objections and commitments. | Accept / edit / dismiss with history; provenance (interaction + quote) always shown. |
| R4.2 | Memory correction and dismissal with audit trail. | Dismissed items excluded from AI context. |
| R4.3 | Document references on account/opportunity. | Stored as links/metadata; no file storage until a provider is chosen. |
| R4.4 | Prompt-injection hardening: delimited untrusted content, output validation, no tool execution from extracted text. | Tests with adversarial content. |
| R4.5 | Summarisation of approved interactions. | Summary labelled AI-generated with source link. |

Data: `ai_action_proposals`, `memory_revisions`, `document_references`.

## Release 5 — Revenue Intelligence — Planned

| ID | Story | Key AC |
|---|---|---|
| R5.1 | Weighted pipeline and forecast categories (commit/best case/pipeline). | Formula shown on screen; unit tests for formulas. |
| R5.2 | Stage ageing and slippage (close date moved, stalled in stage). | Needs `opportunity_stage_history`. |
| R5.3 | Forecast snapshots (weekly). | Immutable snapshot rows; compare week over week. |
| R5.4 | Quota/target tracking per user/team. | Targets table; attainment = closed-won ÷ target. |
| R5.5 | Explainable deal-risk signals. | Each signal lists the rule and the records that triggered it. |
| R5.6 | Calculated account health (replacing the manual score). | Factor breakdown visible. |

## Release 6 — Agents and Integrations — Planned

| ID | Story | Key AC |
|---|---|---|
| R6.1 | Specialist agents (research, meeting prep, follow-up, deal monitor) sharing one governed action layer. | Agents read only permitted data; every proposal/execution in `ai_action_proposals` + audit log; external sends always need confirmation. |
| R6.2 | Integration registry v2: OAuth flows, server-side encrypted credentials, field mapping, sync runs, retries, dead-letter queue, conflict policy. | Secrets never returned by API; sync failures visible. |
| R6.3 | Signed outbound webhooks and documented event contracts (`customer.created`, `opportunity.won`, `commitment.overdue`, …). | HMAC signatures; replay protection; delivery log. Replace `isSafeHttpUrl` with resolved-IP checks. |
| R6.4 | Public REST API with API keys scoped by permission. | Same permission checks as UI routes. |
| R6.5 | Channels incrementally (email + calendar first), respecting consent and provider terms. | Opt-in per mailbox; retention setting honoured. |
| R6.6 | Optional MCP tool surface over the same governed action layer. | Core CRM works without MCP. |

## Next recommended issue

**R1.4 — Workspace invitations and membership.** Without it, every user is the Owner of a one-person workspace, so the role permissions enforced in this branch cannot yet be exercised by real teams, and commitment ownership can only be assigned to oneself.
