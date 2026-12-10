-- MyMark CRM migration 0001 — Release 2: Customer 360, relationship map, commitment ledger,
-- and backfill of granular permissions for existing system roles (ADR-0002).
--
-- Safe on existing data: additive only, every statement is idempotent (IF NOT EXISTS / guarded),
-- new columns have defaults, no rows are deleted. Runs inside one transaction.

BEGIN;

-- 1. Contacts: strength of our relationship with this stakeholder
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "relationship_strength" text DEFAULT 'unknown' NOT NULL;

-- 2. Commitment ledger: provenance + cancellation reason
ALTER TABLE "commitments" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'manual' NOT NULL;
ALTER TABLE "commitments" ADD COLUMN IF NOT EXISTS "cancel_reason" text;

-- 3. Stakeholder relationship graph (ADR-0004)
CREATE TABLE IF NOT EXISTS "contact_relationships" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL REFERENCES "public"."tenants"("id") ON DELETE cascade,
	"account_id" integer NOT NULL REFERENCES "public"."accounts"("id") ON DELETE cascade,
	"from_contact_id" integer NOT NULL REFERENCES "public"."contacts"("id") ON DELETE cascade,
	"to_contact_id" integer NOT NULL REFERENCES "public"."contacts"("id") ON DELETE cascade,
	"relationship_type" text NOT NULL,
	"notes" text,
	"created_by_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_contact_relationships_no_self" CHECK ("from_contact_id" <> "to_contact_id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_contact_relationships_edge" ON "contact_relationships" USING btree ("tenant_id","from_contact_id","to_contact_id","relationship_type");
CREATE INDEX IF NOT EXISTS "idx_contact_relationships_account" ON "contact_relationships" USING btree ("tenant_id","account_id");

-- 4. Indexes for the unified timeline
CREATE INDEX IF NOT EXISTS "idx_audit_logs_tenant_entity" ON "audit_logs" USING btree ("tenant_id","entity_type","entity_id");
CREATE INDEX IF NOT EXISTS "idx_commitments_tenant_account_due" ON "commitments" USING btree ("tenant_id","account_id","due_date");
CREATE INDEX IF NOT EXISTS "idx_interactions_tenant_account_occurred" ON "interactions" USING btree ("tenant_id","account_id","occurred_at");

-- 5. Permission backfill for existing SYSTEM roles so current users keep the access they had
--    before permissions were enforced. Custom roles are not touched.
UPDATE "roles"
SET "permissions" = (
  SELECT jsonb_agg(DISTINCT p ORDER BY p)
  FROM jsonb_array_elements_text("permissions" || '["contacts:write","interactions:write","memories:write","tasks:write"]'::jsonb) AS p
)
WHERE "is_system" = true AND "slug" IN ('owner', 'admin', 'manager', 'rep');

UPDATE "roles"
SET "permissions" = (
  SELECT jsonb_agg(DISTINCT p ORDER BY p)
  FROM jsonb_array_elements_text("permissions" || '["workspace:manage"]'::jsonb) AS p
)
WHERE "is_system" = true AND "slug" IN ('owner', 'admin');

COMMIT;

-- ---------------------------------------------------------------------------
-- ROLLBACK (manual; run only if reverting the application code as well):
-- BEGIN;
-- DROP TABLE IF EXISTS "contact_relationships";
-- DROP INDEX IF EXISTS "idx_audit_logs_tenant_entity";
-- DROP INDEX IF EXISTS "idx_commitments_tenant_account_due";
-- DROP INDEX IF EXISTS "idx_interactions_tenant_account_occurred";
-- UPDATE "commitments" SET "status" = 'open' WHERE "status" = 'proposed';  -- old code does not know 'proposed'
-- ALTER TABLE "commitments" DROP COLUMN IF EXISTS "cancel_reason";
-- ALTER TABLE "commitments" DROP COLUMN IF EXISTS "source";
-- ALTER TABLE "contacts" DROP COLUMN IF EXISTS "relationship_strength";
-- (Extra permissions left in roles are harmless to the old code, which ignored permissions.)
-- COMMIT;
