import type { ModuleKey, Role } from "@prisma/client";

export type { ModuleKey, Role };

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  isActive: boolean;
}

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  isActive: boolean;
}

export interface AccessibleTenantItem extends TenantSummary {
  role: Role;
}

export interface TenantAccessContext {
  user: AuthenticatedUser;
  tenant: TenantSummary;
  role: Role;
  isSupportMode: boolean;
  membershipId: string | null;
}

export interface ActionResult<T = undefined> {
  ok: boolean;
  message?: string;
  error?: string;
  data?: T;
}
