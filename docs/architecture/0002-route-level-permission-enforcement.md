# ADR-0002: Enforce role permissions on every API route

Status: Accepted (2026-12-10)

## Context
Roles store a permission array, and the request context loads it, but no route checked it (audit finding S1). Hiding buttons in the UI is not authorisation.

## Decision
- `src/server/permissions.ts` defines the permission catalogue, the system-role defaults and `hasPermission()`.
- Each route calls `requirePermission(ctx, res, '<perm>')` immediately after resolving the tenant context; failure returns HTTP 403 with `{ error, requiredPermission }`.
- Read routes require the matching `:read` permission; writes require `:write`/`:manage`.
- New granular permissions: `contacts:write`, `interactions:write`, `memories:write`, `tasks:write`, `workspace:manage`. Previously these actions were covered by nothing.
- Migration `0001` backfills these permissions into existing **system** roles (matching by slug) so current users keep the access they had. Custom roles (none exist yet) are not changed.
- The UI reads `bootstrap.user.permissions` only to hide controls the server would reject.

## Mapping (old behaviour → enforced)
| Action | Permission | Roles that have it |
|---|---|---|
| Read accounts/contacts/timeline/commitments/tasks/search/dashboard | `accounts:read` | all |
| Create/update/archive accounts | `accounts:write` | owner, admin, manager, rep |
| Contacts & relationships | `contacts:write` | owner, admin, manager, rep |
| Log interactions | `interactions:write` | owner, admin, manager, rep |
| Customer memory | `memories:write` | owner, admin, manager, rep |
| Commitments | `commitments:write` | owner, admin, manager, rep |
| Tasks | `tasks:write` | owner, admin, manager, rep |
| Leads read/write | `leads:read` / `leads:write` | read: all; write: owner→rep |
| Opportunities read/write | `opportunities:read` / `opportunities:write` | read: all; write: owner→rep |
| AI briefing / copilot | `accounts:read` | all (AI sees only tenant data) |
| Workflows | `workflows:manage` | owner, admin |
| Integrations | `integrations:manage` | owner, admin |
| Workspace settings | `workspace:manage` | owner, admin |
| Governance view (roles, audit log) | `audit:read` | owner, admin |
| Members list; create/list/revoke/resend invitations | `workspace:manage` + invitation role policy (owner → admin/manager/rep/viewer; admin → manager/rep/viewer) | owner, admin |
| Preview/accept an invitation | signed-in user + valid token + verified matching email (the invitee has no workspace yet) | anyone invited |

## Consequences
- Viewers are now genuinely read-only. Managers/reps can no longer change workspace settings, workflows or integrations (they could before, unintentionally).
- Record-level ownership rules (e.g. reps see only their own accounts) are **not** introduced; visibility stays tenant-wide. Revisit with team/territory requirements.
