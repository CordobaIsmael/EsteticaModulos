import type { Role } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertActiveUser, assertRoleAllowed, requireAuth } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import {
  ForbiddenError,
  TenantInactiveError,
  TenantNotFoundError,
} from "@/core/errors";
import type {
  AccessibleTenantItem,
  AuthenticatedUser,
  TenantAccessContext,
} from "@/shared/types";

export interface TenantAccessOptions {
  /** Si se omite, cualquier rol activo (OWNER, RECEPTIONIST, PROFESSIONAL) tiene acceso */
  roles?: readonly Role[];
  /** Cómo resolver el identificador recibido (por defecto "slug" de /t/[slug]) */
  by?: "slug" | "id";
  /** Registra el ingreso en AuditLog cuando un SUPER_ADMIN opera en Modo Soporte */
  recordSupportAudit?: boolean;
  /** Etiqueta de contexto para el registro de auditoría en Modo Soporte */
  auditPath?: string;
}

/**
 * Resuelve y valida el acceso multi-tenant de un usuario autenticado.
 * Reglas estrictas:
 * - Valida user.isActive === true.
 * - Valida que el tenant exista y tenant.isActive === true.
 * - Busca TenantMembership activa (membership.isActive === true).
 * - Si no tiene membresía activa pero es SUPER_ADMIN, concede Modo Soporte
 *   (rol efectivo OWNER) y registra auditoría cuando corresponde.
 * - Nunca confía en un tenantId enviado sin validar membresía contra la base de datos.
 */
export async function resolveTenantAccessForUser(
  userInput: AuthenticatedUser,
  tenantIdentifier: string,
  options: TenantAccessOptions = {}
): Promise<TenantAccessContext> {
  const user = assertActiveUser(userInput);
  const lookupBy = options.by ?? "slug";

  const tenant = await prisma.tenant.findUnique({
    where:
      lookupBy === "id"
        ? { id: tenantIdentifier }
        : { slug: tenantIdentifier },
    select: {
      id: true,
      name: true,
      slug: true,
      timezone: true,
      currency: true,
      isActive: true,
    },
  });

  if (!tenant) {
    throw new TenantNotFoundError();
  }

  if (!tenant.isActive) {
    throw new TenantInactiveError();
  }

  const membership = await prisma.tenantMembership.findUnique({
    where: {
      tenantId_userId: {
        tenantId: tenant.id,
        userId: user.id,
      },
    },
    select: {
      id: true,
      role: true,
      isActive: true,
    },
  });

  if (membership && membership.isActive) {
    assertRoleAllowed(membership.role, options.roles);
    return {
      user,
      tenant,
      role: membership.role,
      isSupportMode: false,
      membershipId: membership.id,
    };
  }

  if (user.isSuperAdmin) {
    const effectiveRole: Role = "OWNER";
    assertRoleAllowed(effectiveRole, options.roles);

    if (options.recordSupportAudit) {
      await recordAuditLog({
        tenantId: tenant.id,
        userId: user.id,
        action: "SUPER_ADMIN_SUPPORT_ACCESS",
        entity: "Tenant",
        entityId: tenant.id,
        metadata: {
          tenantSlug: tenant.slug,
          path: options.auditPath ?? null,
        },
      });
    }

    return {
      user,
      tenant,
      role: effectiveRole,
      isSupportMode: true,
      membershipId: null,
    };
  }

  throw new ForbiddenError(
    "No tenés acceso activo a esta estética."
  );
}

/**
 * Helper obligatorio de contexto para Server Components, Server Actions y Route Handlers.
 */
export async function requireTenantAccess(
  tenantSlugOrId: string,
  options: TenantAccessOptions = {}
): Promise<TenantAccessContext> {
  const user = await requireAuth();
  return resolveTenantAccessForUser(user, tenantSlugOrId, options);
}

/**
 * Lista las estéticas activas en las que el usuario posee una membresía activa.
 */
export async function getUserAccessibleTenants(
  userId: string
): Promise<AccessibleTenantItem[]> {
  const memberships = await prisma.tenantMembership.findMany({
    where: {
      userId,
      isActive: true,
      tenant: {
        isActive: true,
      },
    },
    include: {
      tenant: {
        select: {
          id: true,
          name: true,
          slug: true,
          timezone: true,
          currency: true,
          isActive: true,
        },
      },
    },
    orderBy: {
      tenant: {
        name: "asc",
      },
    },
  });

  return memberships.map((m) => ({
    ...m.tenant,
    role: m.role,
  }));
}

/**
 * Política post-login:
 * - 1 sola membresía activa -> /t/[slug]/mi-agenda (si PROFESSIONAL) o /t/[slug]/dashboard
 * - Varias membresías activas -> /select-tenant
 * - SUPER_ADMIN sin membresías -> /admin
 * - Usuario sin membresías y sin rol super admin -> /no-access
 */
export async function resolvePostLoginRedirect(
  user: AuthenticatedUser
): Promise<string> {
  const tenants = await getUserAccessibleTenants(user.id);

  if (tenants.length === 1 && tenants[0]) {
    const landing =
      tenants[0].role === "PROFESSIONAL" ? "mi-agenda" : "dashboard";
    return `/t/${tenants[0].slug}/${landing}`;
  }

  if (tenants.length > 1) {
    return "/select-tenant";
  }

  if (user.isSuperAdmin) {
    return "/admin";
  }

  return "/no-access";
}

export async function getLinkedProfessionalForUser(
  tenantId: string,
  userId: string
): Promise<{ id: string; name: string; colorHex: string } | null> {
  return prisma.professional.findFirst({
    where: {
      tenantId,
      userId,
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      colorHex: true,
    },
  });
}
