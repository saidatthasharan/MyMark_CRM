/**
 * HTTP hardening for the CRM server (audit finding C-03, roadmap R1.6):
 *  - security headers on every response; HSTS and the Content-Security-Policy only in production;
 *  - fixed-window rate limits in memory (per client IP before authentication, per Firebase user after it).
 *
 * The limits live in each server process. Several CRM copies would each allow the full limit; a shared limit
 * is a later option (decision BD-3). No third-party packages: the header set is short and fixed.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AuthRequest } from '../middleware/auth.ts';

export type CspMode = 'report-only' | 'enforce';

/** The CSP allows only what the app is seen to load: its own bundle, Google Fonts and Firebase Auth (Google sign-in popup). */
export function contentSecurityPolicy(authDomain: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' https://apis.google.com", // Firebase Auth loads Google's API loader for the sign-in popup
    "style-src 'self' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com",
    `frame-src https://${authDomain}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export interface SecurityHeaderOptions {
  production: boolean;
  /** Firebase auth domain (from firebase-applet-config.json); the sign-in popup frames it. */
  authDomain: string;
  cspMode: CspMode;
}

export function securityHeaders(opts: SecurityHeaderOptions): RequestHandler {
  const csp = contentSecurityPolicy(opts.authDomain);
  const cspHeader = opts.cspMode === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    // Strict "same-origin" breaks the Google sign-in popup.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (opts.production) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      // Development (Vite) needs inline scripts and a websocket, so the CSP is production only.
      res.setHeader(cspHeader, csp);
    }
    next();
  };
}

export interface RateLimitOptions {
  /** Shown in logs only. */
  name: string;
  limit: number;
  windowMs: number;
  /** The bucket key, or undefined to skip limiting this request. */
  key: (req: Request) => string | undefined;
  now?: () => number;
}

/** Fixed-window limiter. Over the limit: 429 with Retry-After (seconds). */
export function rateLimit(opts: RateLimitOptions): RequestHandler {
  const now = opts.now ?? Date.now;
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = opts.key(req);
    if (key === undefined) return next();
    const t = now();
    if (buckets.size > 50_000) for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k); // bounded memory
    let b = buckets.get(key);
    if (!b || b.resetAt <= t) {
      b = { count: 0, resetAt: t + opts.windowMs };
      buckets.set(key, b);
    }
    b.count++;
    if (b.count > opts.limit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((b.resetAt - t) / 1000))));
      res.status(429).json({ error: 'Too many requests. Please wait and try again.' });
      return;
    }
    next();
  };
}

/** Reads a positive whole number from the environment, or the default. */
export function envLimit(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}

const MINUTE = 60_000;

/**
 * Default limits per minute. Set generously so normal use of the app (a page load makes several API calls) is
 * never limited; they are there to stop floods and scripted abuse, and can be lowered per environment.
 */
export const DEFAULT_LIMITS = { ipPerMinute: 600, userPerMinute: 300, erpEventsPerMinute: 600 };

/** Per client IP on /api/* (uses Express's req.ip, so `trust proxy` must match the deployment). /api/health is never limited; the ERP receiver has its own limit. */
export function ipRateLimit(): RequestHandler {
  return rateLimit({
    name: 'ip',
    limit: envLimit('CRM_RATE_LIMIT_IP_PER_MIN', DEFAULT_LIMITS.ipPerMinute),
    windowMs: MINUTE,
    key: (req) => (req.path === '/api/health' || req.path === '/api/integrations/erp/events' || !req.path.startsWith('/api/') ? undefined : `ip:${req.ip}`),
  });
}

/** Per client IP on the signed ERP event receiver, applied before its signature check. */
export function erpEventsRateLimit(): RequestHandler {
  return rateLimit({
    name: 'erp-events',
    limit: envLimit('CRM_RATE_LIMIT_ERP_EVENTS_PER_MIN', DEFAULT_LIMITS.erpEventsPerMinute),
    windowMs: MINUTE,
    key: (req) => (req.path === '/api/integrations/erp/events' ? `erp:${req.ip}` : undefined),
  });
}

/** Per Firebase user, after requireAuth. */
export function userRateLimit(): RequestHandler {
  return rateLimit({
    name: 'user',
    limit: envLimit('CRM_RATE_LIMIT_USER_PER_MIN', DEFAULT_LIMITS.userPerMinute),
    windowMs: MINUTE,
    key: (req) => {
      const uid = (req as AuthRequest).user?.uid;
      return uid ? `user:${uid}` : undefined;
    },
  });
}
