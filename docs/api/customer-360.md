# API contract — Customer 360 (Release 2)

Base path `/api/v1`. All routes require `Authorization: Bearer <Firebase ID token>`. Responses are JSON.
Common errors: `400` invalid input (`{ error, details? }`), `401` not signed in, `403` missing permission (`{ error, requiredPermission }`), `404` not found **or belongs to another workspace / archived account** (deliberately indistinguishable), `409` conflict, `500` server error.

## GET /accounts/:id/timeline — `accounts:read`
Query: `types` (comma list of `interaction,commitment,task,opportunity,memory`), `contactId`, `opportunityId`, `q` (≤200 chars, case-insensitive), `limit` (1–500, default 200).

```json
{
  "accountId": 12,
  "total": 37,
  "truncated": false,
  "items": [{
    "key": "commitment:5:completed",
    "kind": "commitment",
    "event": "completed",            // logged | created | proposed | completed | cancelled | stage_changed | recorded
    "recordId": 5,
    "occurredAt": "2026-12-04T09:00:00.000Z",
    "title": "Completed: Send SLA report",
    "body": "Emailed PDF to COO",
    "source": "Commitment ledger",   // provenance label
    "actor": "Asha Rao",
    "contactId": 10, "opportunityId": 100,
    "status": "completed",
    "meta": { "dueDate": "2026-12-05", "commitmentSource": "ai_extraction", "interactionId": 1, "interactionSubject": "Renewal escalation" }
  }]
}
```
At most 500 rows per source are read for one account (documented scale limit for SMB accounts).

## GET /accounts/:id/stakeholders — `accounts:read`
`{ stakeholders: Contact & { interactionCount, lastInteractionAt }[], relationships: Relationship[] }`

## POST /accounts/:id/relationships — `contacts:write`
Body `{ fromContactId, toContactId, relationshipType: reports_to|works_with|influences|sponsors|blocks, notes? }`.
Both contacts must be active contacts of this account. `400` self-link / other account, `409` duplicate. Returns `201 { relationship }`.

## DELETE /relationships/:id — `contacts:write` → `{ success: true }`

## PATCH /contacts/:id — `contacts:write`
Body (all optional, unknown fields rejected): `jobTitle, department, email, phone, relationshipRole, influenceLevel, sentiment, relationshipStrength (strong|moderate|weak|unknown), isPrimary, notes`. Setting `isPrimary: true` clears it on the account's other contacts (one transaction).

## GET /users — `accounts:read`
Workspace members for owner pickers: `{ users: [{ id, fullName, email, status }] }`.

## Commitment ledger
- `GET /commitments` — `accounts:read`. Adds `accountName`, `ownerName`; `status` is the **derived** status (open/at-risk past due → `overdue`). Archived accounts excluded.
- `POST /commitments` — `commitments:write`. Body `{ accountId, title, dueDate (YYYY-MM-DD), contactId?, opportunityId?, ownerUserId?, description?, promisedBy?, sourceQuote?, source?: manual|copilot }`. Linked IDs must belong to the account/workspace.
- `PATCH /commitments/:id` — `commitments:write`. Body `{ status?: open|at_risk|completed|cancelled, completionEvidence?, cancelReason?, title?, dueDate?, ownerUserId?, contactId?, opportunityId? }`.
  Transitions: proposed→open|cancelled; open→at_risk|completed|cancelled; at_risk→open|completed|cancelled; completed/cancelled→open. `completionEvidence` required to complete, `cancelReason` required to cancel. Audit actions: `commitment.confirmed`, `commitment.dismissed`, `commitment.updated`.
- Interactions logged with AI extraction create commitments with `status: "proposed"`, `source: "ai_extraction"`, linked by `interactionId`.

## Dashboard
`GET /dashboard` metrics gain `proposedCommitments`; `openCommitments`, `overdueCommitments` and `commitmentCompletionRate` exclude proposed and cancelled items.
