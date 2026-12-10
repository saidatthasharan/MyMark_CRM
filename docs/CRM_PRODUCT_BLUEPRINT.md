# MyMark CRM — Product Blueprint

## Positioning

MyMark CRM is an AI-native Customer Relationship Operating System for growing SMB and mid-market businesses: persistent customer intelligence, governed AI execution and connected revenue workflows, without heavyweight enterprise implementation.

Three differentiators guide every scope decision:

1. **Persistent Customer Memory** — the CRM remembers needs, decisions and promises, with provenance, and humans can correct it.
2. **Governed AI Execution** — AI proposes; people approve; everything is permission-checked and audited.
3. **Connected Customer Operations** — CRM records link to MyMark ERP Ops, ProcureIQ, RevOps IQ and Sales Agent IQ without duplicating their data.

End-to-end flow: *Capture lead → Understand customer → Guide seller → Automate follow-through → Forecast revenue → Improve outcome.*

Non-goals: cloning every feature of large CRM suites; a visual workflow language; predictive scoring claims without validated data; new infrastructure (Kafka, graph databases, microservices) without a demonstrated need.

## Architecture principles

- **Modular monolith** on the existing stack (Express + React + PostgreSQL/Drizzle + Firebase Auth). New domains get their own server module (`src/server/<domain>.ts`) and are mounted on the same router.
- **Authorisation in the backend.** Every route declares the permission it needs (`requirePermission`). UI hiding is a convenience only. See `docs/architecture/0002-route-level-permission-enforcement.md`.
- **Tenant isolation in every query.** Every table has `tenant_id`; every read and write filters on it; every linked ID in a request body is verified to belong to the same tenant (and the same account where relevant).
- **Relational first.** Exact numbers, statuses, dates and counts come from SQL queries. Full-text/vector retrieval is only for unstructured text and always filtered by tenant and permission. RAG never replaces relational data.
- **AI is untrusted input/output.** Retrieved notes, emails and web content are data, never instructions. AI output that changes records is stored as a *proposal* until a person confirms it.
- **Migrations are committed** and forward-only with documented rollback (ADR-0003).

## Domain model assessment

| Domain entity | Existing table(s) | Assessment | Planned change |
|---|---|---|---|
| Tenant / organisation | `tenants`, `organisations`, `subscriptions`, `entitlements` | Adequate | Enforce entitlement limits (R1) |
| User, role, permission | `users`, `roles` (permission array), `teams` | Roles defined but not enforced; user belongs to one tenant; no invites | Enforce permissions (done, R1); invitations & membership (R1 next) |
| Account / company | `accounts` | Adequate; `health_score` manual | Calculated, explainable health (R5) |
| Contact / stakeholder | `contacts` (role, influence, sentiment) | Good base | Add `relationship_strength`; edit endpoint (done, R2) |
| Relationship graph | — | Missing | `contact_relationships` table (done, R2; ADR-0004) |
| Lead & lead source | `leads` (`source`, `campaign`) | Fit score manual | Rules-based, explainable scoring + dedup + assignment (R3) |
| Opportunity / pipeline / stage | `opportunities` (hard-coded stages) | No pipeline config, no stage history | `pipelines`, `pipeline_stages`, `opportunity_stage_history` (R3/R5) |
| Activity / task / interaction | `interactions`, `tasks` | Good base | Unified timeline read model (done, R2) |
| Commitment / promise | `commitments` | Good base | `source`, `proposed` status, completion notes required, owner reassignment (done, R2) |
| Note / document reference | — (only `interactions.channel = 'document'`) | Missing | `document_references` (R4) |
| Customer memory | `customer_memories` | Good base | Dismiss/correct with history (R4) |
| Workflow / execution | `workflows` (descriptive rows only) | No engine | `workflow_versions`, `workflow_executions` with idempotency keys (R3) |
| Integration / sync / webhook | `integrations`, `external_record_mappings` | Registry only | `integration_credentials` (server-side, encrypted), `sync_runs`, `webhook_deliveries`, dead-letter (R6) |
| AI insight / proposal | `ai_execution_logs` (metadata only) | No proposal record | `ai_action_proposals` with status and approver (R4/R6) |
| Audit event | `audit_logs` | Adequate base | Add `before`/`after` JSON for field changes (R1 backlog) |

### Ownership, lifecycle and deletion rules

- All CRM records belong to exactly one tenant. Deleting a tenant cascades (existing FK behaviour).
- Accounts are soft-deleted (`deleted_at`). Child records stay but are hidden with the account; writes against an archived account are rejected.
- Contacts are soft-deleted. Relationships referencing a contact are hard-deleted with it via FK `ON DELETE CASCADE` only if the contact row itself is removed (hard delete is not exposed in the API).
- Commitments are never hard-deleted through the API; they are `cancelled` with a reason so the ledger keeps its history.
- Retention, export and erasure (DSAR) processes are planned for R1-backlog/R6 and must cover interactions and memories, which hold personal data.

## Release 2 slice (delivered on this branch)

Customer 360 + unified timeline + relationship mapping + commitment ledger. Details, user stories and acceptance criteria are in `docs/CRM_ROADMAP.md` §Release 2. API contract in `docs/api/customer-360.md`.

## Design language

Reuse the CRM's existing system until MyMark ERP Ops assets are accessible: DM Sans / Plus Jakarta Sans / JetBrains Mono; slate neutrals; `slate-900` primary buttons; indigo for AI-originated content; emerald / amber / red for success / warning / danger; white `rounded-xl` cards with `border-slate-200`; compact `text-xs` controls; every view has loading, empty, error and permission-denied states.
