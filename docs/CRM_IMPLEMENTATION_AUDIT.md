# MyMark CRM — Implementation Audit

Audit date: 10 December 2026  
Repository: `saidatthasharan/MyMark_CRM`  
Baseline reviewed: `main` at `803d8de565506a782d9fbbc61ee034e357a6a37e`  
Status: Source-level review only. No local build, runtime, database, security-rule, or end-to-end test was executed.

## Current foundation found

- Firebase sign-in and server-side token verification.
- Tenant/workspace onboarding, subscription and entitlement records.
- Accounts, contacts, leads, opportunities and sales stages.
- Customer interactions, tasks, commitments and customer memory.
- Customer 360 account detail with timeline, stakeholders, memory, deals and commitments.
- Dashboard, global search, AI briefing and AI Copilot.
- Workflow and integration registries, external record mappings.
- Roles, teams, audit logs and AI execution logs.
- Tenant-scoped data access appears in the reviewed API queries.

## Ten-capability assessment

| Capability | Current evidence | Maturity assessment / gap |
|---|---|---|
| 1. Customer 360 and relationship graph | Account detail API/UI; contacts include relationship role, influence and sentiment; timeline, deals and commitments | Foundation exists. Verify actual graph visualisation, relationship edges, stakeholder influence paths and data quality. |
| 2. Persistent AI Customer Memory | Memory table, interaction extraction, provenance/confidence/verification fields and UI | Partial. Add lifecycle, conflict handling, expiry/retention, retrieval and user correction controls. |
| 3. AI Copilot and agents | Gemini-backed briefing/Copilot; interaction intelligence; proposed task/commitment action | Partial. Not yet a specialist agent runtime; formalise tools, approvals, permissions, idempotency and execution logs. |
| 4. Intelligent lead/account management | Lead fit score, buying intent, source, status and qualification fields | Partial. Add explainable scoring, enrichment, duplicate detection, routing and SLA automation. |
| 5. Guided selling | Opportunity stages, probability, risk and next-best-action fields | Partial. Add configurable playbooks, qualification frameworks, stage exit criteria and coaching. |
| 6. Revenue intelligence | Dashboard KPIs, pipeline by stage, account health and deal risk fields | Partial. Add weighted forecast, forecast categories, slippage history, conversion cohorts and renewal signals. |
| 7. No-code workflows and SLA orchestration | Workflow records and enable/approval toggles | Early scaffold. No full visual builder or verified event/action execution engine found. |
| 8. Omnichannel engagement | Interaction records include channel and content; manual interaction logging and extraction | Partial. No verified live email, calendar, WhatsApp, telephony or meeting integrations found. |
| 9. Plug-and-play integration platform | Integration registry, endpoint/event metadata and external record mappings | Early scaffold. OAuth lifecycle, connector adapters, sync jobs, retries, conflict resolution and monitoring need implementation. |
| 10. Enterprise trust and governance | Firebase authentication, tenant-scoped queries, roles/permissions, audit/AI logs, consent flag | Blocker/partial. Permission arrays are loaded into tenant context, but no route-level permission enforcement was found in the reviewed API file. Retention, export, consent lifecycle and security tests remain unverified. |

## Existing core CRM functionality to preserve

Accounts, contacts, leads, opportunities, pipeline stages, interaction logging, tasks, commitments, dashboards, global search, authentication, onboarding, workspace settings, Customer 360 and the current AI experience must remain working during subsequent releases.

## P0 release gate — complete before Release 2 feature work

1. Implement central server-side RBAC checks and declare the permission required by every protected API endpoint.
2. Validate tenant ownership of every referenced related record on create/update operations; test cross-tenant access denial.
3. Restrict workflow/integration administration to authorised roles.
4. Add tests for authentication, roles, tenant isolation, validation and critical CRM CRUD/Customer 360 paths.
5. Add CI for dependency install, typecheck, tests and production build.
6. Establish versioned database migrations and rollback practice.
7. Review Firebase API-key restrictions, authorised domains and Firebase security rules. Keep server credentials and provider secrets out of Git.
8. Remove obsolete AI Studio-specific operational assumptions after verifying the replacement deployment workflow.

Tracking issue: [#1 — CRM release gate](https://github.com/saidatthasharan/MyMark_CRM/issues/1)

### P0 gate status — branch `fix/crm-rbac-release-gate`

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Server-side RBAC on every protected endpoint | Done | `src/server/permissions.ts`; checks in every route of `src/server/crmRoutes.ts`; mapping in `docs/architecture/0002-route-level-permission-enforcement.md`; `tests/integration/rbac.test.ts` fails if a route lacks a check |
| 2 | Tenant ownership of related records; cross-tenant denial | Done | `src/server/recordGuards.ts`; archived accounts blocked; `tests/integration/tenant-isolation.test.ts` |
| 3 | Workflow/integration administration limited to authorised roles | Done | `workflows:manage`, `integrations:manage`, `workspace:manage` (owner, admin only) |
| 4 | Tests: auth, roles, tenant isolation, validation, CRUD, Customer 360 | Done (API level) | `tests/` — run with `npm run test:integration`. No automated browser/UI tests yet |
| 5 | CI: install, typecheck, tests, build | Added — not yet run on GitHub | `.github/workflows/ci.yml`; the same steps pass locally. Confirm the first run on the pull request |
| 6 | Versioned migrations and rollback practice | Done | `drizzle/0000_baseline.sql`, `drizzle/0001_rbac_permission_backfill.sql`, `scripts/migrate.ts`, `docs/architecture/0003-committed-sql-migrations.md` |
| 7 | Firebase API-key restrictions, authorised domains, security rules | Not done — needs Firebase console access | Must be reviewed by the project owner in the Firebase/Google Cloud console |
| 8 | Remove AI Studio-specific operational assumptions | Not done — out of scope for this change | e.g. `vite.config.ts` HMR comments, `.env.example` `APP_URL` note |

Deploying this branch requires running the permission migration on the existing database first (see ADR-0003). Without it, existing reps and managers would lose the ability to add contacts, log interactions, edit memory and manage tasks.

## Release 2 — Customer 360 and Relationship Intelligence

Start only after the P0 gate passes:

- Complete the account relationship model and stakeholder mapping.
- Improve Customer 360 workspace hierarchy and usability, aligned with MyMark ERP Ops.
- Add a complete activity and interaction timeline with evidence links.
- Improve customer memory review, verification, correction and provenance.
- Add the commitment ledger with owner, due date, source interaction, status and completion evidence.
- Add tests for account detail, relationship links, memory lifecycle and commitment workflows.

## Implementation guardrails

- Work on a feature branch and open a pull request; do not commit directly to `main`.
- Preserve current core CRM workflows and seeded demo tenant.
- Do not run destructive migrations or deploy to production without explicit approval.
- Do not claim a feature is complete until backend behaviour, permissions, UI, tests and failure states are verified.
- Keep the architecture modular and avoid adding microservices or infrastructure without demonstrated need.
