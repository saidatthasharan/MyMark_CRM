import { describe, expect, it } from 'vitest';
import { hasPermission, PERMISSIONS, SYSTEM_ROLE_DEFINITIONS } from '../../src/server/permissions.ts';

const role = (slug: string) => SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === slug)!.permissions;

describe('system roles', () => {
  it('only use permissions from the catalogue', () => {
    for (const r of SYSTEM_ROLE_DEFINITIONS) for (const p of r.permissions) expect(PERMISSIONS).toContain(p);
  });
  it('viewer is read-only', () => {
    expect(role('viewer').every((p) => p.endsWith(':read'))).toBe(true);
  });
  it('reps can work records but not administer the workspace', () => {
    expect(hasPermission(role('rep'), 'commitments:write')).toBe(true);
    expect(hasPermission(role('rep'), 'contacts:write')).toBe(true);
    expect(hasPermission(role('rep'), 'workspace:manage')).toBe(false);
    expect(hasPermission(role('rep'), 'integrations:manage')).toBe(false);
  });
  it('owner has every permission', () => {
    for (const p of PERMISSIONS) expect(hasPermission(role('owner'), p)).toBe(true);
  });
  it('denies when permissions are missing', () => {
    expect(hasPermission(undefined, 'accounts:read')).toBe(false);
    expect(hasPermission([], 'accounts:read')).toBe(false);
  });
});
