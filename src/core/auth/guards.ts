import type { Role } from "@prisma/client";
import { getCurrentSession } from "@/core/auth/session";
import { ForbiddenError, UnauthorizedError } from "@/core/errors";
import type { AuthenticatedUser } from "@/shared/types";

export function assertActiveUser(
  user: AuthenticatedUser | null | undefined
): AuthenticatedUser {
  if (!user || !user.isActive) {
    throw new UnauthorizedError("Sesión inválida o usuario inactivo.");
  }
  return user;
}

export function assertRoleAllowed(
  actualRole: Role,
  allowedRoles?: readonly Role[]
): void {
  if (!allowedRoles || allowedRoles.length === 0) {
    return;
  }
  if (!allowedRoles.includes(actualRole)) {
    throw new ForbiddenError(
      `Tu rol (${actualRole}) no tiene permisos para esta operación.`
    );
  }
}

export async function requireAuth(): Promise<AuthenticatedUser> {
  const session = await getCurrentSession();
  if (!session) {
    throw new UnauthorizedError("Debés iniciar sesión para continuar.");
  }
  return assertActiveUser(session.user);
}

export async function requireSuperAdmin(): Promise<AuthenticatedUser> {
  const user = await requireAuth();
  if (!user.isSuperAdmin) {
    throw new ForbiddenError(
      "Esta sección es exclusiva para Super Administradores."
    );
  }
  return user;
}
