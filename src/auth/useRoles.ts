import { useMemo } from "react";
import { useAuth } from "./authcontext";
import { ROLES, type Role } from "./roles";

/**
 * Roles of the signed-in user, from the identity the adapter built (Phase 13):
 * oauth2-proxy's userinfo `groups`, the realm roles listed without prefix. Nothing
 * here decodes a token. What it decides is cosmetic: every API checks roles again
 * from the verified token.
 */
export function useRoles() {
  const { user } = useAuth();

  const roles = useMemo<string[]>(() => user?.roles ?? [], [user]);

  const hasRole = (role: Role): boolean => roles.includes(role);

  const hasAnyRole = (...allowedRoles: Role[]): boolean =>
    allowedRoles.some((r) => roles.includes(r));

  return { roles, hasRole, hasAnyRole };
}

export { ROLES };
