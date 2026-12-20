import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    // checkRevoked (audit finding C-04): a token of a signed-out (revoked) or disabled user is refused at once,
    // not only when it expires. This costs one call from the server to Firebase per request.
    req.user = await adminAuth.verifyIdToken(token, true);
    next();
    return;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    // Log the error code only: never the token.
    console.error('Firebase ID token rejected:', typeof code === 'string' ? code : 'unknown error');
    const message =
      code === 'auth/id-token-revoked'
        ? 'Unauthorized: Token revoked. Please sign in again.'
        : code === 'auth/user-disabled'
          ? 'Unauthorized: User disabled'
          : 'Unauthorized: Invalid token';
    res.status(401).json({ error: message });
    return;
  }
};
