-- MyMark CRM migration 0001 — P0 release gate: permission backfill for existing system roles.
-- No table or column changes. Safe to run more than once (the permission lists are de-duplicated).
--
-- Why: the API now enforces role permissions (docs/architecture/0002). Some actions were never
-- covered by any permission, so they get new ones. This adds them to the built-in roles that
-- could already perform those actions, so existing users keep the access they have today.
--   owner, admin, manager, rep  +  contacts:write, interactions:write, memories:write, tasks:write
--   owner, admin                +  workspace:manage
-- Custom roles (is_system = false) are not changed.

BEGIN;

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
-- ROLLBACK (manual). Only needed if you also roll the application code back.
-- The previous code ignored permissions entirely, so extra entries are harmless; to remove them:
-- BEGIN;
-- UPDATE "roles" SET "permissions" = (
--   SELECT COALESCE(jsonb_agg(p ORDER BY p), '[]'::jsonb)
--   FROM jsonb_array_elements_text("permissions") AS p
--   WHERE p NOT IN ('contacts:write','interactions:write','memories:write','tasks:write','workspace:manage')
-- ) WHERE "is_system" = true;
-- COMMIT;
