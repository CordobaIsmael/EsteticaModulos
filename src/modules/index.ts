import type { ModuleKey } from "@prisma/client";

export interface MountedModuleManifest {
  key: ModuleKey;
  phase: string;
  mounted: boolean;
}

export const MOUNTED_MODULES: readonly MountedModuleManifest[] = [
  { key: "CATALOG", phase: "1A", mounted: true },
  { key: "CLIENTS", phase: "1A", mounted: true },
  { key: "AGENDA", phase: "1A", mounted: true },
  { key: "CLINICAL_RECORDS", phase: "1B", mounted: true },
  { key: "BILLING", phase: "1C", mounted: true },
  { key: "PACKS", phase: "2", mounted: true },
  { key: "INVENTORY", phase: "3A", mounted: true },
  { key: "RETENTION", phase: "3A", mounted: true },
  { key: "COMMISSIONS", phase: "3B", mounted: true },
];
