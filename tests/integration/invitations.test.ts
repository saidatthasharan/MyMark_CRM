/**
 * R1.4 — Workspace invitations and team membership (Issue #3), exercised through the real API.
 * Sign-in is simulated by the test double in helpers.ts:
 *   as(app, 'uid')                          verified uid@example.test
 *   as(app, 'uid;email=x@y.test')           verified x@y.test
 *   as(app, 'uid;unverified')               email not verified
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, as, buildApp, integrationEnabled, onboard, resetDatabase, sql, type App } from './helpers.ts';

describe.skipIf(!integrationEnabled)('workspace invitations', () => {
  let app: App;
  let tenantA: number;
  let tenantB: number;

  const invite = (by: string, email: string, roleSlug: string) =>
    as(app, by).post('/api/v1/workspace/invitations', { email, roleSlug });
  const accept = (who: string, token: string) => as(app, who).post('/api/v1/invitations/accept', { token });
  const tenantCount = async () => Number((await sql<{ c: string }>('SELECT count(*) AS c FROM tenants'))[0].c);

  beforeAll(async () => {
    await resetDatabase();
    app = await buildApp();
    tenantA = await onboard(app, 'ownerA', 'Acme Fasteners');
    tenantB = await onboard(app, 'ownerB', 'Bolt Logistics');
    await addMember(app, 'adminA', tenantA, 'admin');
    await addMember(app, 'repA', tenantA, 'rep');
    await addMember(app, 'viewerA', tenantA, 'viewer');
  });

  describe('creating invitations', () => {
    it('owner invites a rep: returns a one-time token and stores only its hash', async () => {
      const res = await invite('ownerA', '  New.Rep@Example.TEST ', 'rep');
      expect(res.status).toBe(201);
      expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(res.body.invitation).toMatchObject({ email: 'new.rep@example.test', roleSlug: 'rep', status: 'pending' });
      expect(res.body.invitation.tokenHash).toBeUndefined();
      const [row] = await sql<{ token_hash: string; expires_at: Date; created_at: Date }>(
        'SELECT token_hash, expires_at, created_at FROM workspace_invitations WHERE id = $1',
        [res.body.invitation.id]
      );
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.token_hash).not.toContain(res.body.token);
      const allColumns = JSON.stringify(await sql('SELECT * FROM workspace_invitations'));
      expect(allColumns).not.toContain(res.body.token);
      const days = (row.expires_at.getTime() - row.created_at.getTime()) / 86_400_000;
      expect(days).toBeCloseTo(7, 1);
    });

    it('enforces the role policy (no owner invites, admin cannot invite admin)', async () => {
      expect((await invite('ownerA', 'o2@example.test', 'owner')).status).toBe(403);
      expect((await invite('ownerA', 'a2@example.test', 'admin')).status).toBe(201);
      const adminTries = await invite('adminA', 'a3@example.test', 'admin');
      expect(adminTries.status).toBe(403);
      expect(adminTries.body.code).toBe('role_not_allowed');
      expect((await invite('adminA', 'owner2@example.test', 'owner')).status).toBe(403);
      expect((await invite('adminA', 'm1@example.test', 'manager')).status).toBe(201);
      expect((await invite('adminA', 'v1@example.test', 'viewer')).status).toBe(201);
    });

    it('reps and viewers cannot create, list or manage invitations', async () => {
      for (const uid of ['repA', 'viewerA']) {
        expect((await invite(uid, 'x@example.test', 'viewer')).status).toBe(403);
        expect((await as(app, uid).get('/api/v1/workspace/invitations')).status).toBe(403);
        expect((await as(app, uid).get('/api/v1/workspace/members')).status).toBe(403);
      }
      const [{ id }] = await sql<{ id: number }>("SELECT id FROM workspace_invitations WHERE email = 'v1@example.test'");
      expect((await as(app, 'repA').post(`/api/v1/workspace/invitations/${id}/revoke`)).status).toBe(403);
      expect((await as(app, 'repA').post(`/api/v1/workspace/invitations/${id}/resend`)).status).toBe(403);
    });

    it('rejects invalid input, unknown roles, existing members and duplicate pending invitations', async () => {
      expect((await invite('ownerA', 'not-an-email', 'rep')).status).toBe(400);
      expect((await invite('ownerA', 'z@example.test', 'superuser')).status).toBe(403);
      const member = await invite('ownerA', 'REPA@example.test', 'viewer');
      expect(member.status).toBe(409);
      expect(member.body.code).toBe('already_member');
      const dup = await invite('ownerA', 'new.rep@example.test', 'viewer');
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe('duplicate_pending');
    });

    it('admin cannot revoke or resend an admin invitation created by the owner', async () => {
      const [{ id }] = await sql<{ id: number }>("SELECT id FROM workspace_invitations WHERE email = 'a2@example.test'");
      expect((await as(app, 'adminA').post(`/api/v1/workspace/invitations/${id}/revoke`)).status).toBe(403);
      expect((await as(app, 'adminA').post(`/api/v1/workspace/invitations/${id}/resend`)).status).toBe(403);
    });
  });

  describe('accepting invitations', () => {
    it('a verified, matching user joins the invited workspace with the invited role — no new workspace', async () => {
      const { body } = await invite('ownerA', 'priya@example.test', 'rep');
      const before = await tenantCount();
      const preview = await as(app, 'priya;email=priya@example.test').post('/api/v1/invitations/preview', { token: body.token });
      expect(preview.status).toBe(200);
      expect(preview.body).toMatchObject({ workspaceName: 'Acme Fasteners', roleName: 'Account Executive', status: 'pending', invitedEmailHint: 'p***@example.test' });

      const res = await accept('priya;email=Priya@Example.test', body.token); // case-insensitive match
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ joined: true, workspaceName: 'Acme Fasteners' });
      expect(await tenantCount()).toBe(before);

      const boot = await as(app, 'priya;email=priya@example.test').get('/api/v1/bootstrap');
      expect(boot.body.needsOnboarding).toBe(false);
      expect(boot.body.tenant.id).toBe(tenantA);
      expect(boot.body.user.roleSlug).toBe('rep');
      // The new member works with exactly the rep's permissions.
      expect((await as(app, 'priya;email=priya@example.test').post('/api/v1/accounts', { name: 'Priya First Account' })).status).toBe(201);
      expect((await as(app, 'priya;email=priya@example.test').patch('/api/v1/workspace', { name: 'Nope' })).status).toBe(403);

      const members = await as(app, 'ownerA').get('/api/v1/workspace/members');
      expect(members.body.members.map((m: { email: string }) => m.email)).toContain('priya@example.test');
      const list = await as(app, 'ownerA').get('/api/v1/workspace/invitations');
      const inv = list.body.invitations.find((i: { email: string }) => i.email === 'priya@example.test');
      expect(inv.status).toBe('accepted');
    });

    it('the same token cannot be used twice (replay)', async () => {
      const { body } = await invite('ownerA', 'replay@example.test', 'viewer');
      expect((await accept('replay1;email=replay@example.test', body.token)).status).toBe(200);
      const again = await accept('replay2;email=replay@example.test', body.token);
      expect(again.status).toBe(410);
      expect(again.body.code).toBe('already_used');
      // Rejected before the user is attached anywhere.
      expect(await sql("SELECT 1 FROM users WHERE uid = 'replay2' AND tenant_id IS NOT NULL")).toHaveLength(0);
    });

    it('rejects an email that does not match the invitation', async () => {
      const { body } = await invite('ownerA', 'right@example.test', 'rep');
      const res = await accept('intruder;email=wrong@example.test', body.token);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('email_mismatch');
      expect(res.body.error).not.toContain('right@example.test'); // address is masked
      // Rejected before the user is attached anywhere.
      expect(await sql("SELECT 1 FROM users WHERE uid = 'intruder' AND tenant_id IS NOT NULL")).toHaveLength(0);
    });

    it('rejects an unverified email even when it matches', async () => {
      const { body } = await invite('ownerA', 'unverified@example.test', 'rep');
      const res = await accept('unv;email=unverified@example.test;unverified', body.token);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('email_unverified');
      // Once verified, the same (still valid) token works.
      expect((await accept('unv;email=unverified@example.test', body.token)).status).toBe(200);
    });

    it('rejects expired invitations', async () => {
      const { body } = await invite('ownerA', 'late@example.test', 'rep');
      await sql("UPDATE workspace_invitations SET expires_at = now() - interval '1 minute' WHERE email = 'late@example.test'");
      const res = await accept('late;email=late@example.test', body.token);
      expect(res.status).toBe(410);
      expect(res.body.code).toBe('expired');
      const list = await as(app, 'ownerA').get('/api/v1/workspace/invitations');
      expect(list.body.invitations.find((i: { email: string }) => i.email === 'late@example.test').status).toBe('expired');
    });

    it('an expired invitation is superseded when the same email is invited again', async () => {
      const res = await invite('ownerA', 'late@example.test', 'viewer');
      expect(res.status).toBe(201);
      const rows = await sql<{ revoked_at: Date | null }>("SELECT revoked_at FROM workspace_invitations WHERE email = 'late@example.test' ORDER BY id");
      expect(rows).toHaveLength(2);
      expect(rows[0].revoked_at).not.toBeNull();
      expect((await accept('late;email=late@example.test', res.body.token)).status).toBe(200);
    });

    it('rejects revoked invitations', async () => {
      const { body } = await invite('adminA', 'gone@example.test', 'viewer');
      const revoke = await as(app, 'adminA').post(`/api/v1/workspace/invitations/${body.invitation.id}/revoke`);
      expect(revoke.status).toBe(200);
      expect(revoke.body.invitation.status).toBe('revoked');
      const res = await accept('gone;email=gone@example.test', body.token);
      expect(res.status).toBe(410);
      expect(res.body.code).toBe('revoked');
      expect((await as(app, 'adminA').post(`/api/v1/workspace/invitations/${body.invitation.id}/revoke`)).status).toBe(409);
      expect((await as(app, 'adminA').post(`/api/v1/workspace/invitations/${body.invitation.id}/resend`)).status).toBe(409);
    });

    it('resend issues a fresh token and the previous link stops working', async () => {
      const first = await invite('ownerA', 'resend@example.test', 'manager');
      const resent = await as(app, 'ownerA').post(`/api/v1/workspace/invitations/${first.body.invitation.id}/resend`);
      expect(resent.status).toBe(200);
      expect(resent.body.token).not.toBe(first.body.token);
      expect(resent.body.invitation.sendCount).toBe(2);
      const old = await accept('rs;email=resend@example.test', first.body.token);
      expect(old.status).toBe(404);
      expect(old.body.code).toBe('invalid_token');
      expect((await accept('rs;email=resend@example.test', resent.body.token)).status).toBe(200);
      const boot = await as(app, 'rs;email=resend@example.test').get('/api/v1/bootstrap');
      expect(boot.body.user.roleSlug).toBe('manager');
    });

    it('does not silently move a user who already belongs to another workspace', async () => {
      const { body } = await invite('ownerA', 'ownerB@example.test', 'admin');
      const res = await accept('ownerB', body.token);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('member_of_other_workspace');
      const [u] = await sql<{ tenant_id: number }>("SELECT tenant_id FROM users WHERE uid = 'ownerB'");
      expect(u.tenant_id).toBe(tenantB);
      const [{ accepted_at }] = await sql<{ accepted_at: Date | null }>('SELECT accepted_at FROM workspace_invitations WHERE id = $1', [body.invitation.id]);
      expect(accepted_at).toBeNull();
    });

    it('unknown or malformed tokens look identical and reveal nothing', async () => {
      for (const token of ['x'.repeat(43), 'short', '']) {
        const res = await accept('nobody', token);
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('invalid_token');
      }
      expect((await as(app, 'nobody').post('/api/v1/invitations/accept', {})).status).toBe(404);
    });

    it('requires sign-in', async () => {
      const supertest = (await import('supertest')).default;
      expect((await supertest(app).post('/api/v1/invitations/accept').send({ token: 'x'.repeat(43) })).status).toBe(401);
      expect((await supertest(app).post('/api/v1/invitations/preview').send({ token: 'x'.repeat(43) })).status).toBe(401);
    });
  });

  describe('tenant isolation', () => {
    it('another workspace cannot see, revoke or resend these invitations', async () => {
      const { body } = await invite('ownerA', 'isolated@example.test', 'rep');
      const b = as(app, 'ownerB');
      const listB = await b.get('/api/v1/workspace/invitations');
      expect(listB.status).toBe(200);
      expect(listB.body.invitations.some((i: { email: string }) => i.email === 'isolated@example.test')).toBe(false);
      expect((await b.post(`/api/v1/workspace/invitations/${body.invitation.id}/revoke`)).status).toBe(404);
      expect((await b.post(`/api/v1/workspace/invitations/${body.invitation.id}/resend`)).status).toBe(404);
      const membersB = await b.get('/api/v1/workspace/members');
      expect(membersB.body.members.map((m: { email: string }) => m.email)).toEqual(['ownerB@example.test']);
      const [{ revoked_at }] = await sql<{ revoked_at: Date | null }>('SELECT revoked_at FROM workspace_invitations WHERE id = $1', [body.invitation.id]);
      expect(revoked_at).toBeNull();
    });

    it('an invitation cannot grant a role from a different workspace', async () => {
      const roleIds = await sql<{ role_id: number; tenant_id: number; role_tenant: number }>(
        'SELECT i.role_id, i.tenant_id, r.tenant_id AS role_tenant FROM workspace_invitations i JOIN roles r ON r.id = i.role_id'
      );
      expect(roleIds.every((r) => r.tenant_id === r.role_tenant)).toBe(true);
    });
  });

  describe('audit trail', () => {
    it('records creation, resend, revocation and acceptance without storing tokens', async () => {
      const logs = await sql<{ action: string; summary: string; tenant_id: number }>(
        "SELECT action, summary, tenant_id FROM audit_logs WHERE action LIKE 'invitation.%'"
      );
      const actions = new Set(logs.map((l) => l.action));
      for (const a of ['invitation.created', 'invitation.resent', 'invitation.revoked', 'invitation.accepted']) {
        expect(actions.has(a), a).toBe(true);
      }
      expect(logs.every((l) => l.tenant_id === tenantA)).toBe(true);
      const tokens = await sql<{ token_hash: string }>('SELECT token_hash FROM workspace_invitations');
      const text = JSON.stringify(logs);
      for (const t of tokens) expect(text).not.toContain(t.token_hash);
      expect(text).not.toMatch(/[A-Za-z0-9_-]{43}/);
    });
  });

  it('existing CRM onboarding still creates a separate workspace for a user with no invitation', async () => {
    const before = await tenantCount();
    await onboard(app, 'founderC', 'Cobalt Pumps');
    expect(await tenantCount()).toBe(before + 1);
  });
});
