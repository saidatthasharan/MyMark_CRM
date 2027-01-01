# MyCuRe ⇄ MyResoPlan ERP integration API

Base path: `/api/v1`. Every request needs `Authorization: Bearer <Firebase ID token>`.
Errors are JSON `{ "error": "<human message>", "code": "<machine code>" }`.

## How it works

1. MyCuRe never calls ERPNext directly. Every ERP call goes to the **MyMark ERP adapter**: a separate MyMark service in the MyResoPlan repository, `adapters/erpnext-adapter/`. Calls carry a short-lived service token.
2. The adapter picks the ERPNext site from the token's tenant. MyMark operators decide which ERP tenant a CRM workspace maps to, using the server setting `ERP_ADAPTER_TENANT_MAP`. Workspace users cannot change it.
3. Links between CRM records and ERP records are stored in the existing `external_record_mappings` table, against the workspace's existing `erp_ops` integration row:

   | CRM record | ERP record | `externalEntity` value |
   |---|---|---|
   | account | ERPNext Customer | `erpnext_customer` |
   | won opportunity | ERPNext Sales Order | `erpnext_sales_order` |

   The sample-data seeder's demo rows use `erp_customer` and are not touched.
4. ERPNext tells the adapter when records change, using signed webhooks. The adapter then sends MyCuRe a signed event at `POST /api/integrations/erp/events`, which marks the matching link `synced` and writes an audit row.
5. Nothing was migrated: no new tables or columns.

## Endpoints

| Method and path | Permission | What it does |
|---|---|---|
| `GET /erp/status` | integrations:manage | Returns `{configured, connected, reachable, integrationStatus, lastSyncAt}`. `reachable` means the adapter accepted this workspace's token. |
| `GET /erp/items?search=&limit=` | opportunities:read | Lists sellable ERP items, for building sales-order lines. |
| `GET /erp/customers?search=&limit=` | accounts:read | Searches ERP customers in this workspace's ERP tenant. Each result shows `linkedAccountId` if it is already linked. |
| `POST /accounts/:id/erp-link` | accounts:write | With no body: creates the ERP customer (201), or returns the existing link (200). With `{erpCustomerId}`: links to that **existing** ERP customer, creating nothing (200). An ID from another tenant returns 404. A customer already linked to another account returns `409 ERP_CUSTOMER_ALREADY_LINKED`. An account already linked elsewhere returns `409 ACCOUNT_ALREADY_LINKED`. |
| `GET /accounts/:id/erp-finance` | accounts:read | Returns the linked customer's ERP receivables summary and latest 20 submitted invoices. Returns `404 ERP_NOT_LINKED` if the account is not linked yet. |
| `POST /opportunities/:id/erp-sales-order` | opportunities:write | For a **won** opportunity: links the account if needed, then creates the ERP sales order. Body: `{deliveryDate: "YYYY-MM-DD", submit?: boolean, lines: [{itemCode, qty, rate?, warehouse?}]}`. Returns 201 when created, or 200 with the existing order. |
| `POST /api/integrations/erp/events` (outside `/api/v1`) | adapter signature | Inbound adapter events |

## Security properties

| Property | How |
|---|---|
| No cross-tenant mapping | The ERP tenant comes only from `ERP_ADAPTER_TENANT_MAP`, which operators control. A map that gives one ERP tenant to two workspaces is refused at start-up. |
| Tenant isolation | Every route loads the account or opportunity through the caller's workspace; other workspaces' records return 404. The adapter call is then signed for that workspace's ERP tenant only. |
| Permissions | Each route checks one existing permission, as listed in the table above. Viewers can read finance data but cannot link records or create orders. |
| Switch-off | The workspace admin can switch the `erp_ops` integration to `disconnected` with the existing integrations API. ERP actions then return `409 ERP_DISABLED`. |
| Idempotent writes | Each create sends `Idempotency-Key: <prefix>-t<tenant>-<entity>-<id>`. A retry after a crash returns the same ERP record. The adapter stores the key in ERPNext's `mymark_ref` field. |
| Service authentication | HS256 tokens, 60-second lifetime, audience `mymark-erp-adapter`. The token's scope is limited to the one operation, and `sub` is the CRM user, so the adapter's audit log names who acted. |
| Inbound events | `X-MyMark-Signature: v1=hex(HMAC-SHA256(key, ts + "." + body))` is checked in constant time. The timestamp must be within ±5 minutes, and repeated event IDs are ignored. The workspace is found from the event's ERP tenant through the same operator map. |
| Error translation | Adapter validation errors become 422 with the ERP's plain message. Refused service credentials become 502 `ERP_INTEGRATION_MISCONFIGURED`, which is logged for operators and gives users no detail. An unreachable or busy adapter becomes 503. |
| Audit | `erp.customer_linked`, `erp.sales_order_created` and `erp.event.<type>` rows appear in the workspace audit log. |

## Configuration

These are environment variable names only. Values belong in the deployment's secret store.

| Name | Meaning |
|---|---|
| `ERP_ADAPTER_URL` | Adapter base URL |
| `ERP_ADAPTER_CLIENT_ID` | MyCuRe's client ID at the adapter. Use one per environment, e.g. `mycure-staging` and `mycure-prod`. |
| `ERP_ADAPTER_SIGNING_KEY` | HS256 key for that client. Rotate it without downtime: see the adapter README, "Client keys". |
| `ERP_ADAPTER_TENANT_MAP` | JSON object mapping CRM tenant IDs to adapter tenant IDs, e.g. `{"12":"tenant-a"}` |
| `ERP_EVENTS_SIGNING_KEY` | Key the adapter uses to sign events sent to MyCuRe |
| `ERP_IDEMPOTENCY_PREFIX` | Optional, default `mycure`. Must be unique per CRM installation or database. |

## Tests

- `tests/unit/erpAdapterClient.test.ts`: configuration rules, token format, event signatures.
- `tests/integration/erp-integration.test.ts`: real PostgreSQL plus a stand-in adapter that checks tokens like the real one. Covers permissions, tenant isolation, idempotency, error translation and signed events.
- Linking to an existing customer is tested by E09 (stand-in adapter) and L07 (live).
- `tests/integration/erp-e2e.test.ts`: **live** chain, MyCuRe → real adapter → ERPNext tenant-a and tenant-b → webhooks → adapter → MyCuRe. Runs only with `ERP_E2E=1` and a running adapter.

## Known gaps

- Event de-duplication is held in memory (one instance). Production needs a shared store.
- No UI yet; this is the server API only.
- The won-opportunity flow needs ERP item codes from the caller. There is no product mapping between CRM and ERP yet.
- Account updates are not pushed to the ERP after the first link. Customer edits made in the ERP are recorded as events but not copied back.

## MySource supplier directory API

MySource can read supplier organisations and their contact directory from MyCuRe without using Firebase user tokens or accessing the CRM database directly.

### Supplier classification

A MyCuRe workspace admin classifies an existing account using:

`PATCH /api/v1/accounts/:id/relationship-type`

Body: `{"relationshipType":"supplier"}`

Allowed values are `customer`, `supplier`, `partner` and `other`. This endpoint requires the existing `integrations:manage` permission, is tenant-scoped, and writes an audit event. It stores the classification in the existing account `customFields.mymark_relationship_type` JSONB field; no migration is required. Only accounts explicitly classified as `supplier` are exposed to MySource.

### Service endpoints

| Method and path | Scope | What it does |
|---|---|---|
| `GET /api/integrations/mysource/v1/suppliers?search=&limit=&offset=` | `suppliers:read` | Lists active accounts classified as suppliers in the mapped MyCuRe workspace. |
| `GET /api/integrations/mysource/v1/suppliers/:id` | `suppliers:read` | Returns one supplier and its active contact directory. |

These are machine-to-machine endpoints authenticated with a short-lived HS256 bearer token. The token audience is `mymark-mycure-api`, issuer is the configured MySource client ID, and scope must be exactly `suppliers:read`. MyCuRe validates the HMAC signature, token lifetime (maximum 120 seconds), source organisation ID and the operator-controlled tenant map. The CRM tenant is never accepted from a query parameter, request body or URL.

### Configuration

| Name | Meaning |
|---|---|
| `MYSOURCE_CLIENT_ID` | MySource service identity registered with MyCuRe |
| `MYSOURCE_CLIENT_SECRET` | Dedicated HS256 key (minimum 32 characters; one key per environment) |
| `MYSOURCE_TENANT_MAP_JSON` | JSON object mapping MySource organisation IDs to unique MyCuRe numeric tenant IDs, e.g. `{"org-demo-001":42}` |

No supplier data is shared until the MyCuRe operator configures the mapping and a MySource service identity, and the workspace's existing `procure_iq` integration is not disconnected. Supplier and contact records are read-only through this API; create/update operations remain in MyCuRe.
