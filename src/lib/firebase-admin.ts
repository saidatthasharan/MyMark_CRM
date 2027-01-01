import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

const LOOKUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const LOOKUP_TIMEOUT_MS = 10_000;

function authError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

/** Firebase's REST error names, as the codes the Admin SDK uses. */
const LOOKUP_ERRORS: Record<string, string> = {
  TOKEN_EXPIRED: 'auth/id-token-revoked', // the signature and expiry were already checked, so this means revoked
  USER_DISABLED: 'auth/user-disabled',
  USER_NOT_FOUND: 'auth/user-not-found',
  INVALID_ID_TOKEN: 'auth/argument-error',
};

/**
 * Refuses revoked tokens and disabled or deleted users. The Admin SDK's own check needs a Google service account,
 * which hosts outside Google Cloud do not have. Here the user's own token is the credential, with the public web
 * API key, so no secret is needed. Any failure to get a clear answer refuses the token.
 */
async function assertActive(token: string, decoded: DecodedIdToken): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${LOOKUP_URL}?key=${encodeURIComponent(firebaseConfig.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
  } catch {
    throw authError('auth/network-request-failed');
  }
  const body = (await res.json().catch(() => null)) as {
    users?: { localId?: string; disabled?: boolean; validSince?: string }[];
    error?: { message?: string };
  } | null;
  if (!res.ok) {
    const name = body?.error?.message?.split(/[\s:]/)[0] ?? '';
    throw authError(LOOKUP_ERRORS[name] ?? 'auth/internal-error');
  }
  const user = body?.users?.[0];
  if (!user || user.localId !== decoded.uid) throw authError('auth/user-not-found');
  if (user.disabled) throw authError('auth/user-disabled');
  if (user.validSince && decoded.auth_time < Number(user.validSince)) throw authError('auth/id-token-revoked');
}

export const adminAuth = {
  /** Checks the signature, project and expiry; with checkRevoked, also that the user is active and not signed out. */
  async verifyIdToken(token: string, checkRevoked = false): Promise<DecodedIdToken> {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    if (checkRevoked) await assertActive(token, decoded);
    return decoded;
  },
};
