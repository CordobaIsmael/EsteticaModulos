import type { ModuleKey } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  getAllModuleDefinitions,
  getModuleByRouteSlug,
  getTransitiveDependencies,
  getTransitiveDependents,
  isModuleEffectivelyEnabled,
  MODULE_KEYS,
  MODULE_REGISTRY,
  validateModuleDisable,
  validateModuleEnable,
} from "@/core/modules/registry";

describe("Module Registry & Dependency Graph", () => {
  it("registra los 9 módulos con routeSlugs únicos", () => {
    const definitions = getAllModuleDefinitions();
    expect(definitions).toHaveLength(9);

    const slugs = new Set(definitions.map((d) => d.routeSlug));
    expect(slugs.size).toBe(MODULE_KEYS.length);

    for (const def of definitions) {
      expect(getModuleByRouteSlug(def.routeSlug)?.key).toBe(def.key);
    }
  });

  it("respeta exactamente las dependencias aprobadas (incluyendo COMMISSIONS)", () => {
    expect(MODULE_REGISTRY.CATALOG.dependencies).toEqual([]);
    expect(MODULE_REGISTRY.CLIENTS.dependencies).toEqual([]);
    expect(MODULE_REGISTRY.INVENTORY.dependencies).toEqual([]);
    expect(MODULE_REGISTRY.AGENDA.dependencies).toEqual(["CATALOG", "CLIENTS"]);
    expect(MODULE_REGISTRY.CLINICAL_RECORDS.dependencies).toEqual(["CLIENTS"]);
    expect(MODULE_REGISTRY.PACKS.dependencies).toEqual(["CATALOG", "CLIENTS"]);
    expect(MODULE_REGISTRY.BILLING.dependencies).toEqual(["CATALOG", "CLIENTS"]);
    expect(MODULE_REGISTRY.COMMISSIONS.dependencies).toEqual([
      "CATALOG",
      "AGENDA",
      "BILLING",
    ]);
    expect(MODULE_REGISTRY.RETENTION.dependencies).toEqual([
      "CLIENTS",
      "AGENDA",
    ]);
  });

  it("resuelve dependencias transitivas correctamente", () => {
    const commissionsDeps = getTransitiveDependencies("COMMISSIONS");
    expect(new Set(commissionsDeps)).toEqual(
      new Set<ModuleKey>(["CATALOG", "CLIENTS", "AGENDA", "BILLING"])
    );

    const clientsDependents = getTransitiveDependents("CLIENTS");
    expect(new Set(clientsDependents)).toEqual(
      new Set<ModuleKey>([
        "AGENDA",
        "CLINICAL_RECORDS",
        "PACKS",
        "BILLING",
        "COMMISSIONS",
        "RETENTION",
      ])
    );
  });

  it("bloquea activar un módulo si faltan dependencias directas o transitivas", () => {
    const result = validateModuleEnable(
      "COMMISSIONS",
      new Set<ModuleKey>(["CATALOG", "AGENDA"])
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(new Set(result.missingDependencies)).toEqual(
        new Set<ModuleKey>(["CLIENTS", "BILLING"])
      );
    }

    const okResult = validateModuleEnable(
      "COMMISSIONS",
      new Set<ModuleKey>(["CATALOG", "CLIENTS", "AGENDA", "BILLING"])
    );
    expect(okResult).toEqual({ ok: true });
  });

  it("bloquea desactivar un módulo si otros módulos activos dependen de él", () => {
    const enabled = new Set<ModuleKey>([
      "CATALOG",
      "CLIENTS",
      "AGENDA",
      "BILLING",
      "COMMISSIONS",
    ]);

    const disableClients = validateModuleDisable("CLIENTS", enabled);
    expect(disableClients.ok).toBe(false);
    if (!disableClients.ok) {
      expect(new Set(disableClients.activeDependents)).toEqual(
        new Set<ModuleKey>(["AGENDA", "BILLING", "COMMISSIONS"])
      );
    }

    const disableCommissions = validateModuleDisable("COMMISSIONS", enabled);
    expect(disableCommissions).toEqual({ ok: true });
  });

  it("isModuleEffectivelyEnabled exige dependencias transitivas activas", () => {
    const broken = new Set<ModuleKey>(["AGENDA", "CATALOG"]); // falta CLIENTS
    expect(isModuleEffectivelyEnabled("AGENDA", broken)).toBe(false);

    const healthy = new Set<ModuleKey>(["AGENDA", "CATALOG", "CLIENTS"]);
    expect(isModuleEffectivelyEnabled("AGENDA", healthy)).toBe(true);
  });
});
