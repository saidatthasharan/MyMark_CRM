/**
 * Invitation create / revoke / resend must never succeed without an audit record (PR #4 correction).
 * A database trigger makes audit_logs inserts for invitation actions fail, simulating an audit outage;
 * the invitation change must then be rolled back and the API must report the failure.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { addMember, as, buildApp, integrationEnabled, onboard, resetDatabase, sql, type App } from './helpers.ts';

const BREAK_AUDIT = `
  CREATE OR REPLACE FUNCTION test_fail_invitation_audit() RETURNS trigger AS $$
  BEGIN
    IF NEW.action LIKE 'invitation.%' THEN
      RAISE EXCEPTION 'simulated audit outage';
    END IF;
    RETURN NEW;
  END $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS test_fail_invitation_audit ON audit_logs;
  CREATE TRIGGER test_fail_invitation_audit BEFORE INSERT ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION test_fail_invitation_audit();`;
const RESTORE_AUDIT = `
  DROP TRIGGER IF EXISTS test_fail_invitation_audit ON audit_logs;
  DROP FUNCTION IF EXISTS test_fail_invitation_audit();`;

describe.skipIf(!integrationEnabled)('invitation audit is transactional', () => {
  let app: App;
  let tenant: number;
  const invitationAuditCount = async () =>
    Number((await sql<{ c: string }>("SELECT count(*) AS c FROM audit_logs WHERE action LIKE 'invitation.%'"))[0].c);

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenant = await onboard(app, 'auditOwner', 'Audit Works Ltd');
    await addMember(app, 'auditAdmin', tenant, 'admin');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await sql(RESTORE_AUDIT);
  });

  /** Runs `fn` while audit inserts fail, capturing everything written to console.error. */
  async function withAuditOutage<T>(fn: () => Promise<T>) {
    const logged: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
    await sql(BREAK_AUDIT);
    try {
      return { result: await fn(), logged };
    } finally {
      await sql(RESTORE_AUDIT);
    }
  }

  it('create: no invitation is stored and no link is issued when the audit insert fails', async () => {
    const auditBefore = await invitationAuditCount();
    const { result: res, logged } = await withAuditOutage(() =>
      as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'first@example.test', roleSlug: 'rep' })
    );
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('audit_write_failed');
    expect(res.body.token).toBeUndefined();
    expect(await sql("SELECT id FROM workspace_invitations WHERE email = 'first@example.test'")).toHaveLength(0);
    expect(await invitationAuditCount()).toBe(auditBefore);
    expect(logged.join('\n')).toContain('audit_write_failed');

    // Nothing was left behind: the same invitation can be created normally afterwards, with its audit row.
    const ok = await as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'first@example.test', roleSlug: 'rep' });
    expect(ok.status).toBe(201);
    const audit = await sql<{ entity_id: number }>(
      "SELECT entity_id FROM audit_logs WHERE action = 'invitation.created' AND entity_id = $1",
      [ok.body.invitation.id]
    );
    expect(audit).toHaveLength(1);
  });

  it('create: superseding an expired invitation is rolled back too', async () => {
    const first = await as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'stale@example.test', roleSlug: 'viewer' });
    await sql("UPDATE workspace_invitations SET expires_at = now() - interval '1 hour' WHERE id = $1", [first.body.invitation.id]);
    const { result: res } = await withAuditOutage(() =>
      as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'stale@example.test', roleSlug: 'viewer' })
    );
    expect(res.status).toBe(500);
    const rows = await sql<{ id: number; revoked_at: Date | null }>(
      "SELECT id, revoked_at FROM workspace_invitations WHERE email = 'stale@example.test'"
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].revoked_at).toBeNull(); // the old invitation was not closed
  });

  it('revoke: the invitation stays pending when the audit insert fails', async () => {
    const created = await as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'keep@example.test', roleSlug: 'rep' });
    const auditBefore = await invitationAuditCount();
    const { result: res } = await withAuditOutage(() =>
      as(app, 'auditAdmin').post(`/api/v1/workspace/invitations/${created.body.invitation.id}/revoke`)
    );
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('audit_write_failed');
    const [row] = await sql<{ revoked_at: Date | null; revoked_by_user_id: number | null }>(
      'SELECT revoked_at, revoked_by_user_id FROM workspace_invitations WHERE id = $1',
      [created.body.invitation.id]
    );
    expect(row).toEqual({ revoked_at: null, revoked_by_user_id: null });
    expect(await invitationAuditCount()).toBe(auditBefore);
    // The link still works because the revoke never happened.
    const preview = await as(app, 'someone').post('/api/v1/invitations/preview', { token: created.body.token });
    expect(preview.body.status).toBe('pending');

    // Once the audit log is healthy, the revoke succeeds and is audited.
    const ok = await as(app, 'auditAdmin').post(`/api/v1/workspace/invitations/${created.body.invitation.id}/revoke`);
    expect(ok.status).toBe(200);
    expect(await invitationAuditCount()).toBe(auditBefore + 1);
  });

  it('resend: the old link keeps working and no new link is issued when the audit insert fails', async () => {
    const created = await as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'resend@example.test', roleSlug: 'manager' });
    const [before] = await sql<{ token_hash: string; send_count: number; expires_at: Date }>(
      'SELECT token_hash, send_count, expires_at FROM workspace_invitations WHERE id = $1',
      [created.body.invitation.id]
    );
    const auditBefore = await invitationAuditCount();
    const { result: res, logged } = await withAuditOutage(() =>
      as(app, 'auditOwner').post(`/api/v1/workspace/invitations/${created.body.invitation.id}/resend`)
    );
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('audit_write_failed');
    expect(res.body.token).toBeUndefined();
    const [after] = await sql<{ token_hash: string; send_count: number; expires_at: Date }>(
      'SELECT token_hash, send_count, expires_at FROM workspace_invitations WHERE id = $1',
      [created.body.invitation.id]
    );
    expect(after).toEqual(before);
    expect(await invitationAuditCount()).toBe(auditBefore);
    const preview = await as(app, 'someone').post('/api/v1/invitations/preview', { token: created.body.token });
    expect(preview.status).toBe(200);
    expect(preview.body.status).toBe('pending');

    // Server logs from the failure contain neither the token nor its hash.
    const text = logged.join('\n');
    expect(text).not.toContain(created.body.token);
    expect(text).not.toContain(before.token_hash);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });

  it('failure logs never include query parameters, token hashes or plaintext tokens', async () => {
    const { logged } = await withAuditOutage(async () => {
      await as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'log@example.test', roleSlug: 'rep' });
    });
    const text = logged.join('\n');
    expect(text).toContain('simulated audit outage'); // useful diagnosis is kept
    expect(text).not.toMatch(/params:/i);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
    expect(text).not.toMatch(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/);
  });

  it('acceptance is unchanged: it is audited and an audit failure rolls the join back', async () => {
    const created = await as(app, 'auditOwner').post('/api/v1/workspace/invitations', { email: 'joiner@example.test', roleSlug: 'rep' });
    const { result: failed } = await withAuditOutage(() =>
      as(app, 'joiner;email=joiner@example.test').post('/api/v1/invitations/accept', { token: created.body.token })
    );
    expect(failed.status).toBe(500);
    expect(await sql("SELECT 1 FROM users WHERE uid = 'joiner' AND tenant_id IS NOT NULL")).toHaveLength(0);
    const [inv] = await sql<{ accepted_at: Date | null }>('SELECT accepted_at FROM workspace_invitations WHERE id = $1', [created.body.invitation.id]);
    expect(inv.accepted_at).toBeNull();

    const ok = await as(app, 'joiner;email=joiner@example.test').post('/api/v1/invitations/accept', { token: created.body.token });
    expect(ok.status).toBe(200);
    expect(
      await sql("SELECT 1 FROM audit_logs WHERE action = 'invitation.accepted' AND entity_id = $1", [created.body.invitation.id])
    ).toHaveLength(1);
  });
});
