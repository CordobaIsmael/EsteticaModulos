import type { ModuleKey } from "@prisma/client";

/**
 * Punto de anclaje del Monolito Modular (src/modules/).
 *
 * En Fase 0 no se implementa lógica de negocio de módulos (agenda, clientes,
 * caja, stock, etc.). A partir de Fase 1+, cada módulo vivirá autocontenido en:
 *   src/modules/<module-slug>/
 *     - service.ts     (casos de uso con tenantId obligatorio)
 *     - schemas.ts     (validación Zod)
 *     - actions.ts     (Server Actions protegidas por requireTenantAccess + requireModule)
 *     - components/    (UI del módulo)
 */
export interface MountedModuleManifest {
  key: ModuleKey;
  phase: string;
  mounted: boolean;
}

export const MOUNTED_MODULES: readonly MountedModuleManifest[] = [];
