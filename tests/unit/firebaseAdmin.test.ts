import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdkVerify = vi.fn();
vi.mock('firebase-admin/app', () => ({ getApps: () => [], getApp: vi.fn(), initializeApp: () => ({}) }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: sdkVerify }) }));

import { adminAuth } from '../../src/lib/firebase-admin.ts';

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

describe('adminAuth.verifyIdToken', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    sdkVerify.mockResolvedValue({ uid: 'u1', auth_time: 1000 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('accepts an active user, sending the token in the body and not in the URL', async () => {
    reply(200, { users: [{ localId: 'u1', validSince: '1000' }] });
    await expect(adminAuth.verifyIdToken('tok', true)).resolves.toMatchObject({ uid: 'u1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain('tok=');
    expect(JSON.parse(init.body)).toEqual({ idToken: 'tok' });
  });

  it('never asks about a token whose signature is bad', async () => {
    sdkVerify.mockRejectedValueOnce(new Error('bad signature'));
    await expect(adminAuth.verifyIdToken('tok', true)).rejects.toThrow('bad signature');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['signed in before the revocation time', 200, { users: [{ localId: 'u1', validSince: '1001' }] }, 'auth/id-token-revoked'],
    ['reported as revoked', 400, { error: { message: 'TOKEN_EXPIRED' } }, 'auth/id-token-revoked'],
    ['disabled (error)', 400, { error: { message: 'USER_DISABLED : blocked' } }, 'auth/user-disabled'],
    ['disabled (record)', 200, { users: [{ localId: 'u1', disabled: true }] }, 'auth/user-disabled'],
    ['deleted', 400, { error: { message: 'USER_NOT_FOUND' } }, 'auth/user-not-found'],
    ['a different user', 200, { users: [{ localId: 'u2' }] }, 'auth/user-not-found'],
    ['no user returned', 200, {}, 'auth/user-not-found'],
    ['Firebase failing', 503, {}, 'auth/internal-error'],
  ])('refuses: %s', async (_name, status, body, code) => {
    reply(status, body);
    await expect(adminAuth.verifyIdToken('tok', true)).rejects.toMatchObject({ code });
  });

  it('refuses when Firebase cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(adminAuth.verifyIdToken('tok', true)).rejects.toMatchObject({ code: 'auth/network-request-failed' });
  });
});
