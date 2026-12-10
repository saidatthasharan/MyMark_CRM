import type { Response } from 'express';

/**
 * Permission catalogue. Every /api/v1 route (except bootstrap/onboarding)
 * must check one of these on the server. See docs/architecture/0002.
 */
export const PERMISSIONS = [
  'accounts:read',
  'accounts:write',
  'contacts:write',
  'interactions:write',
  'memories:write',
  'commitments:write',
  'tasks:write',
  'leads:read',
  'leads:write',
  'opportunities:read',
  'opportunities:write',
  'opportunities:approve',
  'workflows:manage',
  'integrations:manage',
  'workspace:manage',
  'governance:manage',
  'audit:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const SELLER_WRITE: Permission[] = [
  'accounts:read',
  'accounts:write',
  'contacts:write',
  'interactions:write',
  'memories:write',
  'commitments:write',
  'tasks:write',
  'leads:read',
  'leads:write',
  'opportunities:read',
  'opportunities:write',
];

export const SYSTEM_ROLE_DEFINITIONS: Array<{
  name: string;
  slug: string;
  permissions: Permission[];
}> = [
  {
    name: 'Workspace Owner',
    slug: 'owner',
    permissions: [
      ...SELLER_WRITE,
      'opportunities:approve',
      'workflows:manage',
      'integrations:manage',
      'workspace:manage',
      'governance:manage',
      'audit:read',
    ],
  },
  {
    name: 'Enterprise Admin',
    slug: 'admin',
    permissions: [
      ...SELLER_WRITE,
      'opportunities:approve',
      'workflows:manage',
      'integrations:manage',
      'workspace:manage',
      'audit:read',
    ],
  },
  {
    name: 'Revenue Manager',
    slug: 'manager',
    permissions: [...SELLER_WRITE, 'opportunities:approve'],
  },
  {
    name: 'Account Executive',
    slug: 'rep',
    permissions: [...SELLER_WRITE],
  },
  {
    name: 'Read-Only Observer',
    slug: 'viewer',
    permissions: ['accounts:read', 'leads:read', 'opportunities:read'],
  },
];

export function hasPermission(granted: readonly string[] | null | undefined, required: Permission): boolean {
  return Array.isArray(granted) && granted.includes(required);
}

/**
 * Returns true when allowed. Otherwise writes a 403 response and returns false,
 * so routes can do: `if (!requirePermission(ctx, res, 'accounts:write')) return;`
 */
export function requirePermission(
  ctx: { permissions: readonly string[] },
  res: Response,
  required: Permission
): boolean {
  if (hasPermission(ctx.permissions, required)) return true;
  res.status(403).json({
    error: 'You do not have permission to perform this action.',
    requiredPermission: required,
  });
  return false;
}
