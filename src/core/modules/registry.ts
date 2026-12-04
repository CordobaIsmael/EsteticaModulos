import type { ModuleKey, Role } from "@prisma/client";

export type ModuleIconName =
  | "sparkles"
  | "calendar"
  | "users"
  | "file-heart"
  | "package"
  | "receipt"
  | "percent"
  | "boxes"
  | "repeat";

export interface ModuleDefinition {
  key: ModuleKey;
  name: string;
  shortName: string;
  description: string;
  /** Segmento base relativo a /t/[slug]/ (ej: "agenda" => /t/[slug]/agenda) */
  routeSlug: string;
  icon: ModuleIconName;
  /** Dependencias directas requeridas para habilitar y ejecutar el módulo */
  dependencies: readonly ModuleKey[];
  /** Roles que pueden ver y operar este módulo en el sidebar administrativo */
  allowedRoles: readonly Role[];
  /** Orden sugerido en navegación lateral y panel admin */
  order: number;
}

export const MODULE_KEYS: readonly ModuleKey[] = [
  "CATALOG",
  "CLIENTS",
  "AGENDA",
  "CLINICAL_RECORDS",
  "PACKS",
  "BILLING",
  "COMMISSIONS",
  "INVENTORY",
  "RETENTION",
] as const;

export const MODULE_REGISTRY: Record<ModuleKey, ModuleDefinition> = {
  CATALOG: {
    key: "CATALOG",
    name: "Catálogo de Servicios",
    shortName: "Catálogo",
    description:
      "Tratamientos, duraciones, precios base, profesionales, cabinas y aparatología.",
    routeSlug: "catalog",
    icon: "sparkles",
    dependencies: [],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 10,
  },
  CLIENTS: {
    key: "CLIENTS",
    name: "Clientes",
    shortName: "Clientes",
    description:
      "Base de pacientes/clientes, datos de contacto, etiquetas e historial general.",
    routeSlug: "clients",
    icon: "users",
    dependencies: [],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 20,
  },
  AGENDA: {
    key: "AGENDA",
    name: "Agenda y Turnos",
    shortName: "Agenda",
    description:
      "Gestión de visitas encadenadas por profesional, cabina y equipo, señas y lista de espera.",
    routeSlug: "agenda",
    icon: "calendar",
    dependencies: ["CATALOG", "CLIENTS"],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 30,
  },
  CLINICAL_RECORDS: {
    key: "CLINICAL_RECORDS",
    name: "Historia Clínica",
    shortName: "Historia Clínica",
    description:
      "Fichas estéticas, evoluciones por sesión, consentimientos y fotos privadas.",
    routeSlug: "clinical-records",
    icon: "file-heart",
    dependencies: ["CLIENTS"],
    allowedRoles: ["OWNER", "RECEPTIONIST", "PROFESSIONAL"],
    order: 40,
  },
  PACKS: {
    key: "PACKS",
    name: "Packs y Sesiones",
    shortName: "Packs",
    description:
      "Venta de paquetes de sesiones, saldo restante y consumo prorrateado.",
    routeSlug: "packs",
    icon: "package",
    dependencies: ["CATALOG", "CLIENTS"],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 50,
  },
  BILLING: {
    key: "BILLING",
    name: "Caja y Facturación",
    shortName: "Caja",
    description:
      "Cobros, medios de pago, cierre de caja diario y comprobantes.",
    routeSlug: "billing",
    icon: "receipt",
    dependencies: ["CATALOG", "CLIENTS"],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 60,
  },
  COMMISSIONS: {
    key: "COMMISSIONS",
    name: "Comisiones",
    shortName: "Comisiones",
    description:
      "Liquidación de comisiones a profesionales sobre sesiones ejecutadas y cobros reales.",
    routeSlug: "commissions",
    icon: "percent",
    dependencies: ["CATALOG", "AGENDA", "BILLING"],
    allowedRoles: ["OWNER"],
    order: 70,
  },
  INVENTORY: {
    key: "INVENTORY",
    name: "Stock e Insumos",
    shortName: "Stock",
    description:
      "Control de insumos de cabina, productos de reventa, alertas de stock mínimo.",
    routeSlug: "inventory",
    icon: "boxes",
    dependencies: [],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 80,
  },
  RETENTION: {
    key: "RETENTION",
    name: "Retención y Seguimiento",
    shortName: "Retención",
    description:
      "Recordatorios, seguimiento post-sesión y reactivación de clientes inactivos.",
    routeSlug: "retention",
    icon: "repeat",
    dependencies: ["CLIENTS", "AGENDA"],
    allowedRoles: ["OWNER", "RECEPTIONIST"],
    order: 90,
  },
};

export function getModuleDefinition(key: ModuleKey): ModuleDefinition {
  return MODULE_REGISTRY[key];
}

export function getAllModuleDefinitions(): ModuleDefinition[] {
  return MODULE_KEYS.map((key) => MODULE_REGISTRY[key]).sort(
    (a, b) => a.order - b.order
  );
}

export function getModuleByRouteSlug(
  routeSlug: string
): ModuleDefinition | null {
  const normalized = routeSlug.trim().toLowerCase();
  for (const key of MODULE_KEYS) {
    if (MODULE_REGISTRY[key].routeSlug === normalized) {
      return MODULE_REGISTRY[key];
    }
  }
  return null;
}

export function buildModuleRoute(tenantSlug: string, key: ModuleKey): string {
  return `/t/${tenantSlug}/${MODULE_REGISTRY[key].routeSlug}`;
}

export function getTransitiveDependencies(key: ModuleKey): ModuleKey[] {
  const visited = new Set<ModuleKey>();
  const visiting = new Set<ModuleKey>();
  const ordered: ModuleKey[] = [];

  function visit(current: ModuleKey): void {
    if (visited.has(current)) return;
    if (visiting.has(current)) {
      throw new Error(
        `Ciclo detectado en dependencias de módulos involucrando a ${current}.`
      );
    }
    visiting.add(current);

    for (const dep of MODULE_REGISTRY[current].dependencies) {
      visit(dep);
      if (!ordered.includes(dep)) {
        ordered.push(dep);
      }
    }

    visiting.delete(current);
    visited.add(current);
  }

  visit(key);
  return ordered;
}

export function getTransitiveDependents(key: ModuleKey): ModuleKey[] {
  return MODULE_KEYS.filter(
    (candidate) =>
      candidate !== key && getTransitiveDependencies(candidate).includes(key)
  );
}

export function validateModuleEnable(
  key: ModuleKey,
  currentlyEnabled: ReadonlySet<ModuleKey>
): { ok: true } | { ok: false; missingDependencies: ModuleKey[] } {
  const required = getTransitiveDependencies(key);
  const missingDependencies = required.filter(
    (dep) => !currentlyEnabled.has(dep)
  );

  if (missingDependencies.length > 0) {
    return { ok: false, missingDependencies };
  }
  return { ok: true };
}

export function validateModuleDisable(
  key: ModuleKey,
  currentlyEnabled: ReadonlySet<ModuleKey>
): { ok: true } | { ok: false; activeDependents: ModuleKey[] } {
  const dependents = getTransitiveDependents(key);
  const activeDependents = dependents.filter((dep) =>
    currentlyEnabled.has(dep)
  );

  if (activeDependents.length > 0) {
    return { ok: false, activeDependents };
  }
  return { ok: true };
}

export function isModuleEffectivelyEnabled(
  key: ModuleKey,
  enabledModules: ReadonlySet<ModuleKey>
): boolean {
  if (!enabledModules.has(key)) return false;
  return getTransitiveDependencies(key).every((dep) => enabledModules.has(dep));
}
