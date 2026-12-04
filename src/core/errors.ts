import type { ModuleKey } from "@prisma/client";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Autenticación requerida.") {
    super(message, 401, "UNAUTHORIZED");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "No tenés permisos para realizar esta acción.") {
    super(message, 403, "FORBIDDEN");
  }
}

export class TenantNotFoundError extends AppError {
  constructor(message = "Estética no encontrada.") {
    super(message, 404, "TENANT_NOT_FOUND");
  }
}

export class TenantInactiveError extends AppError {
  constructor(message = "Esta estética se encuentra inactiva.") {
    super(message, 403, "TENANT_INACTIVE");
  }
}

export class ModuleDisabledError extends AppError {
  public readonly moduleKey: ModuleKey;
  public readonly missingDependencies: ModuleKey[];

  constructor(
    moduleKey: ModuleKey,
    missingDependencies: ModuleKey[] = [],
    message?: string
  ) {
    const defaultMsg =
      missingDependencies.length > 0
        ? `El módulo ${moduleKey} requiere los módulos activos: ${missingDependencies.join(", ")}.`
        : `El módulo ${moduleKey} no está habilitado para esta estética.`;
    super(message ?? defaultMsg, 403, "MODULE_DISABLED");
    this.moduleKey = moduleKey;
    this.missingDependencies = missingDependencies;
  }
}

export class ModuleDependencyError extends AppError {
  public readonly moduleKey: ModuleKey;
  public readonly blockingModules: ModuleKey[];

  constructor(
    moduleKey: ModuleKey,
    blockingModules: ModuleKey[],
    message: string
  ) {
    super(message, 409, "MODULE_DEPENDENCY_VIOLATION");
    this.moduleKey = moduleKey;
    this.blockingModules = blockingModules;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, "VALIDATION_ERROR");
  }
}

export interface ConflictDetail {
  resourceType: "PROFESSIONAL" | "ROOM" | "EQUIPMENT" | "CLIENT";
  resourceId: string;
  resourceName: string;
  conflictStart: string;
  conflictEnd: string;
}

export class ResourceConflictError extends AppError {
  public readonly conflict: ConflictDetail;

  constructor(message: string, conflict: ConflictDetail) {
    super(message, 409, "RESOURCE_CONFLICT");
    this.conflict = conflict;
  }
}
