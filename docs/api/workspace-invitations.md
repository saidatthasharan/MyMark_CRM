# Workspace invitations & members API (R1.4, Issue #3)

Base path: `/api/v1`. Every request needs `Authorization: Bearer <Firebase ID token>`.
Errors are JSON `{ "error": "<human message>", "code": "<machine code>" }`.

## How it works
1. An Owner or Admin creates an invitation for an email address and a role.
2. The API returns a **one-time token**. The UI turns it into a link: `https://<app>/#invite=<token>`.
   The token is in the URL fragment (`#`), which browsers never send to servers or in `Referer` headers.
3. The inviter sends the link themselves (email, chat). **No email provider is used** (out of scope).
4. The invitee opens the link, signs in with Google, sees the workspace name and role, and clicks Join.
5. The server checks the token and the signed-in, **verified** email, then attaches the user to the
   workspace with the invited role. No new workspace is created.

## Security properties
| Property | How |
|---|---|
| Token cannot be guessed | 32 random bytes (256 bits), URL-safe base64 |
| Token is never stored | Only `sha256(token)` is saved (`workspace_invitations.token_hash`). Tokens are never logged or written to the audit log |
| Single use | Acceptance sets `accepted_at` with a conditional update (`WHERE accepted_at IS NULL AND revoked_at IS NULL`), so two simultaneous requests cannot both succeed |
| Expiry | 7 days from creation or last resend |
| Revoke / resend | Revoke sets `revoked_at`. Resend replaces the hash with a new token's hash, so the old link stops working immediately |
| Right person | Firebase `email_verified` must be `true`, and the normalised (trimmed, lower-case) email must equal the invited address |
| No silent moves | A user who already belongs to a workspace gets `409 member_of_other_workspace`. Moving between workspaces is not supported |
| Role policy | Owner may invite Admin, Manager, Rep, Viewer. Admin may invite Manager, Rep, Viewer. Nobody can invite an Owner. Admins cannot revoke/resend invitations for roles they could not grant |
| Tenant isolation | All admin routes filter by the caller's workspace; other workspaces' invitations return 404 |
| Duplicates | At most one open invitation per email per workspace (database partial unique index). A new invite for an email with a *pending* invitation returns `409 duplicate_pending`; an *expired* one is closed and replaced |
| Audit | `invitation.created`, `invitation.resent`, `invitation.revoked`, `invitation.accepted` in the workspace audit log. Each audit row is written **in the same database transaction** as the change: if the audit write fails, the change is rolled back and the API returns `500 audit_write_failed`, so no invitation change can exist without its audit record |
| No secrets in logs | Failure logs record only the error kind and PostgreSQL code/message, never query text, parameters, token hashes or tokens |

## Endpoints

### `GET /workspace/members` — `workspace:manage`
`200 { members: [{ id, fullName, email, status, lastLoginAt, joinedAt, roleSlug, roleName, isYou }], invitableRoles: string[] }`

### `GET /workspace/invitations` — `workspace:manage`
`200 { invitations: Invitation[], invitableRoles: string[] }` (newest first, up to 200)

`Invitation = { id, email, roleSlug, roleName, status: 'pending'|'accepted'|'revoked'|'expired', expiresAt, createdAt, lastSentAt, sendCount, invitedByName, acceptedAt, acceptedByName, revokedAt }`

### `POST /workspace/invitations` — `workspace:manage`
Body `{ email, roleSlug }` → `201 { invitation, token }`. The `token` is returned **only here and on resend**.

| Status | code | When |
|---|---|---|
| 400 | `invalid_payload` | bad email / missing role |
| 400 | `unknown_role` | role not found in this workspace |
| 403 | `role_not_allowed` | role policy forbids it (e.g. Admin inviting Admin, anyone inviting Owner) |
| 409 | `already_member` | that email is already a member |
| 409 | `duplicate_pending` | a pending invitation exists (`invitationId` included) — use resend |
| 500 | `audit_write_failed` | the audit record could not be written; nothing was saved and no link was issued |

### `POST /workspace/invitations/:id/revoke` — `workspace:manage`
`200 { invitation }`. `404 not_found` (other workspace / unknown), `403 role_not_allowed`, `409 already_accepted|already_revoked`, `500 audit_write_failed` (invitation left unchanged).

### `POST /workspace/invitations/:id/resend` — `workspace:manage`
Issues a fresh token, resets expiry to 7 days, increments `sendCount`. `200 { invitation, token }`. Same errors as revoke; on `500 audit_write_failed` the previous link keeps working and no new link is issued.

### `POST /invitations/preview` — any signed-in user
Body `{ token }` → `200 { workspaceName, roleName, invitedEmailHint: "p***@acme.in", expiresAt, status }`.
`404 invalid_token` for unknown, malformed or superseded tokens (indistinguishable on purpose).

### `POST /invitations/accept` — any signed-in user
Body `{ token }` → `200 { joined: true, workspaceName, roleName }`.

| Status | code | When |
|---|---|---|
| 404 | `invalid_token` | unknown, malformed, or replaced by a resend |
| 410 | `already_used` / `revoked` / `expired` | token no longer valid |
| 403 | `email_unverified` | Firebase email not verified |
| 403 | `email_mismatch` | signed-in email ≠ invited email (invited address shown masked) |
| 409 | `already_member` | already in this workspace |
| 409 | `member_of_other_workspace` | already in a different workspace — not moved |
| 409 | `state_changed` | accepted/revoked by another request at the same moment |

## Database
Migration `drizzle/0002_workspace_invitations.sql` (additive; rollback SQL at the end of the file). Apply with `npm run db:migrate`.

## Not included (Issue #3 scope)
Email delivery, membership in more than one workspace, changing a member's role or removing a member, SCIM/SSO.
