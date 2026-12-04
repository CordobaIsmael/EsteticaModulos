import type { ModuleKey } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { prisma } from "@/core/db/prisma";
import {
  ModuleDependencyError,
  ModuleDisabledError,
  TenantInactiveError,
  TenantNotFoundError,
} from "@/core/errors";
import {
  getAllModuleDefinitions,
  getModuleDefinition,
  getTransitiveDependencies,
  isModuleEffectivelyEnabled,
  validateModuleDisable,
  validateModuleEnable,
  type ModuleDefinition,
} from "@/core/modules/registry";

export async function getEnabledModulesForTenant(tenantId: string): Promise<{
  rawEnabled: Set<ModuleKey>;
  effectiveEnabled: Set<ModuleKey>;
}> {
  const rows = await prisma.tenantModule.findMany({
    where: { tenantId, enabled: true },
    select: { moduleKey: true },
  });

  const rawEnabled = new Set<ModuleKey>(rows.map((r) => r.moduleKey));
  const effectiveEnabled = new Set<ModuleKey>();

  for (const key of rawEnabled) {
    if (isModuleEffectivelyEnabled(key, rawEnabled)) {
      effectiveEnabled.add(key);
    }
  }

  return { rawEnabled, effectiveEnabled };
}

export async function getNavigationModulesForTenant(
  tenantId: string,
  role?: "OWNER" | "RECEPTIONIST" | "PROFESSIONAL"
): Promise<ModuleDefinition[]> {
  const { effectiveEnabled } = await getEnabledModulesForTenant(tenantId);
  return getAllModuleDefinitions().filter(
    (mod) =>
      effectiveEnabled.has(mod.key) &&
      (!role || mod.allowedRoles.includes(role))
  );
}

/**
 * Guarda reutilizable obligatoria para Server Actions, Route Handlers y Pages de módulos.
 * Verifica:
 * 1. Que el tenant exista y esté activo (isActive === true).
 * 2. Que el módulo esté habilitado para ese tenant.
 * 3. Que todas sus dependencias transitivas también estén habilitadas.
 */
export async function requireModule(
  tenantId: string,
  moduleKey: ModuleKey
): Promise<{ tenantId: string; moduleKey: ModuleKey }> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      isActive: true,
      modules: {
        where: { enabled: true },
        select: { moduleKey: true },
      },
    },
  });

  if (!tenant) {
    throw new TenantNotFoundError();
  }

  if (!tenant.isActive) {
    throw new TenantInactiveError();
  }

  const enabledSet = new Set<ModuleKey>(tenant.modules.map((m) => m.moduleKey));

  if (!enabledSet.has(moduleKey)) {
    throw new ModuleDisabledError(moduleKey);
  }

  const missingDeps = getTransitiveDependencies(moduleKey).filter(
    (dep) => !enabledSet.has(dep)
  );
  if (missingDeps.length > 0) {
    throw new ModuleDisabledError(moduleKey, missingDeps);
  }

  return { tenantId: tenant.id, moduleKey };
}

/**
 * Activa o desactiva un módulo de un tenant con bloqueo estricto de dependencias
 * dentro de una transacción y registro automático en AuditLog.
 */
export async function setTenantModuleEnabled(input: {
  tenantId: string;
  moduleKey: ModuleKey;
  enabled: boolean;
  actorUserId: string;
}): Promise<{ moduleKey: ModuleKey; enabled: boolean }> {
  const { tenantId, moduleKey, enabled, actorUserId } = input;

  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        slug: true,
        modules: {
          where: { enabled: true },
          select: { moduleKey: true },
        },
      },
    });

    if (!tenant) {
      throw new TenantNotFoundError();
    }

    const currentlyEnabled = new Set<ModuleKey>(
      tenant.modules.map((m) => m.moduleKey)
    );

    if (enabled) {
      const check = validateModuleEnable(moduleKey, currentlyEnabled);
      if (!check.ok) {
        const depNames = check.missingDependencies
          .map((k) => getModuleDefinition(k).shortName)
          .join(", ");
        throw new ModuleDependencyError(
          moduleKey,
          check.missingDependencies,
          `No se puede activar ${getModuleDefinition(moduleKey).name} sin activar antes: ${depNames}.`
        );
      }
    } else {
      const check = validateModuleDisable(moduleKey, currentlyEnabled);
      if (!check.ok) {
        const depNames = check.activeDependents
          .map((k) => getModuleDefinition(k).shortName)
          .join(", ");
        throw new ModuleDependencyError(
          moduleKey,
          check.activeDependents,
          `No se puede desactivar ${getModuleDefinition(moduleKey).name} porque dependen de él: ${depNames}.`
        );
      }
    }

    const updated = await tx.tenantModule.upsert({
      where: {
        tenantId_moduleKey: {
          tenantId,
          moduleKey,
        },
      },
      create: {
        tenantId,
        moduleKey,
        enabled,
      },
      update: {
        enabled,
      },
      select: {
        id: true,
        moduleKey: true,
        enabled: true,
      },
    });

    await recordAuditLog(
      {
        tenantId,
        userId: actorUserId,
        action: enabled ? "TENANT_MODULE_ENABLED" : "TENANT_MODULE_DISABLED",
        entity: "TenantModule",
        entityId: updated.id,
        metadata: {
          moduleKey,
          enabled,
          tenantSlug: tenant.slug,
        },
      },
      tx
    );

    return {
      moduleKey: updated.moduleKey,
      enabled: updated.enabled,
    };
  });
}
