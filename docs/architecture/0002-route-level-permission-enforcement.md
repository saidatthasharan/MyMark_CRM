# ADR-0002: Enforce role permissions on every API route

Status: Accepted (2026-12-10) — P0 release gate, Issue #1

## Context
Roles store a permission array and the request context loads it, but no API route checked it. Any signed-in member could create, edit and archive records, change workspace settings, and switch workflows and integrations on or off by calling the API directly. Hiding buttons in the UI is not authorisation.

## Decision
- `src/server/permissions.ts` holds the permission catalogue, the built-in role defaults and `requirePermission()`.
- Every route in `src/server/crmRoutes.ts` (except `GET /bootstrap` and `POST /onboarding`, which any signed-in user needs to get started) calls `requirePermission(ctx, res, '<permission>')` immediately after loading the caller's workspace. A refusal returns HTTP 403 `{ error, requiredPermission }`.
- A user with no role has no permissions (deny by default).
- An automated test (`tests/integration/rbac.test.ts`) fails if any route is added without a permission check.
- New permissions for actions that previously had none: `contacts:write`, `interactions:write`, `memories:write`, `tasks:write`, `workspace:manage`. Migration `0001` adds them to existing built-in roles so current users keep their access.
- Related records: `src/server/recordGuards.ts` checks that a contact or deal ID sent in a request belongs to the caller's workspace and to the same account; new activity cannot be added to an archived account.

## Endpoint → permission
| Endpoint | Permission | Built-in roles that have it |
|---|---|---|
| `GET /dashboard`, `/search`, `/accounts`, `/accounts/:id` (Customer 360), `/commitments`, `/tasks`, `/workflows`, `/integrations`, `/ai/briefing`, `POST /ai/copilot` | `accounts:read` | all |
| `POST /accounts`, `PATCH /accounts/:id`, `DELETE /accounts/:id` (archive) | `accounts:write` | owner, admin, manager, rep |
| `POST /accounts/:id/contacts` | `contacts:write` | owner, admin, manager, rep |
| `POST /accounts/:id/interactions` | `interactions:write` | owner, admin, manager, rep |
| `POST /accounts/:id/memories`, `PATCH /memories/:id` | `memories:write` | owner, admin, manager, rep |
| `GET /leads` | `leads:read` | all |
| `POST /leads`, `PATCH /leads/:id` | `leads:write` | owner, admin, manager, rep |
| `POST /leads/:id/convert` | `leads:write` + `accounts:write` + `opportunities:write` | owner, admin, manager, rep |
| `GET /opportunities` | `opportunities:read` | all |
| `POST /opportunities`, `PATCH /opportunities/:id` | `opportunities:write` | owner, admin, manager, rep |
| `POST /commitments`, `PATCH /commitments/:id` | `commitments:write` | owner, admin, manager, rep |
| `POST /tasks`, `PATCH /tasks/:id` | `tasks:write` | owner, admin, manager, rep |
| `PATCH /workspace` | `workspace:manage` | owner, admin |
| `PATCH /workflows/:id` | `workflows:manage` | owner, admin |
| `PATCH /integrations/:id` | `integrations:manage` | owner, admin |
| `GET /governance` (roles, audit log, AI log) | `audit:read` | owner, admin |

## Consequences
- Viewers are genuinely read-only. Managers and reps can no longer change workspace settings, workflows or integrations (previously possible by accident of missing checks).
- Everyone can still *see* the workflow and integration lists (they contain no credentials); only changes are restricted, as Issue #1 requires.
- Visibility stays workspace-wide: there is no "reps see only their own accounts" rule. Revisit when team/territory requirements exist.
- `opportunities:approve` and `governance:manage` exist on roles but no endpoint uses them yet.
