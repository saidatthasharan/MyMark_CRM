# Service API for MyMark Connect (read only)

`GET /api/connect/v1/{accounts|contacts|leads|opportunities}?after=<id>&limit=<1-200>` returns `{ "data": [...], "next": <id or null> }` in ID order.

- **Off by default.** It answers 503 until `CONNECT_SIGNING_KEY`, `CONNECT_CLIENT_ID` and `CONNECT_TENANT_MAP` are all set.
- **Sign-in:** `Authorization: Bearer` with an HS256 token of at most 5 minutes. Claims: `iss` (client ID, also `kid`), `aud` = `mymark-crm-connect`, `tenant_id` (a name from `CONNECT_TENANT_MAP`), `scope` (for example `accounts:read contacts:read`), `iat`, `exp`.
- **Workspace:** decided only by the token and the operator's map.
- **Fields:** a fixed short list. Notes, scores, custom fields and AI output are never returned.
- **Deleted records:** returned as `{ id, updatedAt, deleted: true }` with no other data. Contacts and opportunities of a deleted account count as deleted.
- **`erpCustomerId`:** the ERP customer this CRM created or linked for the account, if any.
- **Audit:** one `connect.read` row each time a list is read from the start.
- **Rotating the key:** set `new,old`, change Connect, then set `new`.
- It cannot write business data.
