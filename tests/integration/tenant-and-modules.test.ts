import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import {
  createSession,
  getSessionByRawToken,
  revokeAllUserSessions,
} from "@/core/auth/session";
import { prisma } from "@/core/db/prisma";
import {
  ForbiddenError,
  ModuleDependencyError,
  ModuleDisabledError,
  TenantInactiveError,
} from "@/core/errors";
import {
  getNavigationModulesForTenant,
  requireModule,
  setTenantModuleEnabled,
} from "@/core/modules/guards";
import {
  resolvePostLoginRedirect,
  resolveTenantAccessForUser,
} from "@/core/tenant/context";

const RUN_TAG = `it_${Date.now()}`;

describe("Multi-tenant isolation, role authorization & module guards (PostgreSQL)", () => {
  let tenantAId = "";
  let tenantASlug = "";
  let tenantBId = "";
  let tenantBSlug = "";

  let ownerAUser = {
    id: "",
    email: `owner_a_${RUN_TAG}@test.local`,
    name: "Owner A",
    isSuperAdmin: false,
    isActive: true,
  };
  let proMultiUser = {
    id: "",
    email: `pro_multi_${RUN_TAG}@test.local`,
    name: "Profesional Externa",
    isSuperAdmin: false,
    isActive: true,
  };
  let superAdminUser = {
    id: "",
    email: `super_${RUN_TAG}@test.local`,
    name: "Super Soporte",
    isSuperAdmin: true,
    isActive: true,
  };
  let noTenantUser = {
    id: "",
    email: `none_${RUN_TAG}@test.local`,
    name: "Sin Acceso",
    isSuperAdmin: false,
    isActive: true,
  };

  beforeAll(async () => {
    const passwordHash = await hashPassword("TestPass123!");
    tenantASlug = `estetica-a-${RUN_TAG}`;
    tenantBSlug = `estetica-b-${RUN_TAG}`;

    const [tA, tB] = await Promise.all([
      prisma.tenant.create({
        data: { name: "Estética A", slug: tenantASlug, isActive: true },
      }),
      prisma.tenant.create({
        data: { name: "Estética B", slug: tenantBSlug, isActive: true },
      }),
    ]);
    tenantAId = tA.id;
    tenantBId = tB.id;

    const [uOwnerA, uPro, uSuper, uNone] = await Promise.all([
      prisma.user.create({
        data: {
          email: ownerAUser.email,
          name: ownerAUser.name,
          passwordHash,
          isSuperAdmin: false,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: proMultiUser.email,
          name: proMultiUser.name,
          passwordHash,
          isSuperAdmin: false,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: superAdminUser.email,
          name: superAdminUser.name,
          passwordHash,
          isSuperAdmin: true,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: noTenantUser.email,
          name: noTenantUser.name,
          passwordHash,
          isSuperAdmin: false,
          isActive: true,
        },
      }),
    ]);

    ownerAUser = {
      id: uOwnerA.id,
      email: uOwnerA.email,
      name: uOwnerA.name,
      isSuperAdmin: uOwnerA.isSuperAdmin,
      isActive: uOwnerA.isActive,
    };
    proMultiUser = {
      id: uPro.id,
      email: uPro.email,
      name: uPro.name,
      isSuperAdmin: uPro.isSuperAdmin,
      isActive: uPro.isActive,
    };
    superAdminUser = {
      id: uSuper.id,
      email: uSuper.email,
      name: uSuper.name,
      isSuperAdmin: uSuper.isSuperAdmin,
      isActive: uSuper.isActive,
    };
    noTenantUser = {
      id: uNone.id,
      email: uNone.email,
      name: uNone.name,
      isSuperAdmin: uNone.isSuperAdmin,
      isActive: uNone.isActive,
    };

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAUser.id, role: "OWNER", isActive: true },
        { tenantId: tenantAId, userId: proMultiUser.id, role: "PROFESSIONAL", isActive: true },
        { tenantId: tenantBId, userId: proMultiUser.id, role: "RECEPTIONIST", isActive: true },
      ],
    });

    await prisma.tenantModule.createMany({
      data: [
        { tenantId: tenantAId, moduleKey: "CATALOG", enabled: true },
        { tenantId: tenantAId, moduleKey: "CLIENTS", enabled: true },
        { tenantId: tenantAId, moduleKey: "AGENDA", enabled: true },
        { tenantId: tenantAId, moduleKey: "INVENTORY", enabled: false },
      ],
    });
  });

  afterAll(async () => {
    const userIds = [
      ownerAUser.id,
      proMultiUser.id,
      superAdminUser.id,
      noTenantUser.id,
    ].filter(Boolean);
    const tenantIds = [tenantAId, tenantBId].filter(Boolean);

    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { tenantId: { in: tenantIds } },
          { userId: { in: userIds } },
        ],
      },
    });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it("aísla tenants: OWNER de Estética A no puede acceder a Estética B", async () => {
    const okAccess = await resolveTenantAccessForUser(ownerAUser, tenantASlug);
    expect(okAccess.tenant.id).toBe(tenantAId);
    expect(okAccess.role).toBe("OWNER");
    expect(okAccess.isSupportMode).toBe(false);

    await expect(
      resolveTenantAccessForUser(ownerAUser, tenantBSlug)
    ).rejects.toThrow(ForbiddenError);
  });

  it("aplica guardas de autorización por rol dentro del mismo tenant", async () => {
    await expect(
      resolveTenantAccessForUser(proMultiUser, tenantASlug, {
        roles: ["OWNER"],
      })
    ).rejects.toThrow(ForbiddenError);

    const allowed = await resolveTenantAccessForUser(
      proMultiUser,
      tenantASlug,
      { roles: ["OWNER", "PROFESSIONAL"] }
    );
    expect(allowed.role).toBe("PROFESSIONAL");
  });

  it("revoca acceso por membresía sin afectar otras estéticas del mismo usuario", async () => {
    await prisma.tenantMembership.update({
      where: {
        tenantId_userId: { tenantId: tenantAId, userId: proMultiUser.id },
      },
      data: { isActive: false },
    });

    await expect(
      resolveTenantAccessForUser(proMultiUser, tenantASlug)
    ).rejects.toThrow(ForbiddenError);

    const stillActiveInB = await resolveTenantAccessForUser(
      proMultiUser,
      tenantBSlug
    );
    expect(stillActiveInB.tenant.id).toBe(tenantBId);
    expect(stillActiveInB.role).toBe("RECEPTIONIST");

    // Restaurar para tests siguientes
    await prisma.tenantMembership.update({
      where: {
        tenantId_userId: { tenantId: tenantAId, userId: proMultiUser.id },
      },
      data: { isActive: true },
    });
  });

  it("permite al SUPER_ADMIN ingresar en Modo Soporte y registra AuditLog", async () => {
    const access = await resolveTenantAccessForUser(superAdminUser, tenantASlug, {
      recordSupportAudit: true,
      auditPath: `/t/${tenantASlug}/dashboard`,
    });

    expect(access.isSupportMode).toBe(true);
    expect(access.role).toBe("OWNER");

    const audit = await prisma.auditLog.findFirst({
      where: {
        tenantId: tenantAId,
        userId: superAdminUser.id,
        action: "SUPER_ADMIN_SUPPORT_ACCESS",
      },
    });
    expect(audit).not.toBeNull();
  });

  it("resuelve redirección post-login según política de Fase 0", async () => {
    expect(await resolvePostLoginRedirect(ownerAUser)).toBe(
      `/t/${tenantASlug}/dashboard`
    );
    expect(await resolvePostLoginRedirect(proMultiUser)).toBe("/select-tenant");
    expect(await resolvePostLoginRedirect(superAdminUser)).toBe("/admin");
    expect(await resolvePostLoginRedirect(noTenantUser)).toBe("/no-access");
  });

  it("invalida sesiones en DB al revocar o desactivar usuario", async () => {
    const session = await createSession(ownerAUser.id);
    const active = await getSessionByRawToken(session.rawToken);
    expect(active?.user.id).toBe(ownerAUser.id);

    await prisma.user.update({
      where: { id: ownerAUser.id },
      data: { isActive: false },
    });
    expect(await getSessionByRawToken(session.rawToken)).toBeNull();

    await prisma.user.update({
      where: { id: ownerAUser.id },
      data: { isActive: true },
    });
    await revokeAllUserSessions(ownerAUser.id);
    expect(await getSessionByRawToken(session.rawToken)).toBeNull();
  });

  it("requireModule permite módulos activos y bloquea módulos apagados o sin dependencias", async () => {
    const ok = await requireModule(tenantAId, "AGENDA");
    expect(ok).toEqual({ tenantId: tenantAId, moduleKey: "AGENDA" });

    await expect(requireModule(tenantAId, "INVENTORY")).rejects.toThrow(
      ModuleDisabledError
    );

    // Simular inconsistencia manual en BD: COMMISSIONS activo pero sin BILLING
    await prisma.tenantModule.upsert({
      where: { tenantId_moduleKey: { tenantId: tenantAId, moduleKey: "COMMISSIONS" } },
      create: { tenantId: tenantAId, moduleKey: "COMMISSIONS", enabled: true },
      update: { enabled: true },
    });

    await expect(requireModule(tenantAId, "COMMISSIONS")).rejects.toThrow(
      ModuleDisabledError
    );

    const navModules = await getNavigationModulesForTenant(tenantAId);
    expect(navModules.map((m) => m.key)).not.toContain("COMMISSIONS");
    expect(navModules.map((m) => m.key)).not.toContain("INVENTORY");
    expect(navModules.map((m) => m.key)).toContain("AGENDA");

    // Limpiar COMMISSIONS para probar setTenantModuleEnabled
    await prisma.tenantModule.update({
      where: { tenantId_moduleKey: { tenantId: tenantAId, moduleKey: "COMMISSIONS" } },
      data: { enabled: false },
    });
  });

  it("setTenantModuleEnabled bloquea violaciones de dependencias y audita cambios válidos", async () => {
    // No se puede activar COMMISSIONS sin BILLING
    await expect(
      setTenantModuleEnabled({
        tenantId: tenantAId,
        moduleKey: "COMMISSIONS",
        enabled: true,
        actorUserId: superAdminUser.id,
      })
    ).rejects.toThrow(ModuleDependencyError);

    // No se puede apagar CLIENTS porque AGENDA depende de él
    await expect(
      setTenantModuleEnabled({
        tenantId: tenantAId,
        moduleKey: "CLIENTS",
        enabled: false,
        actorUserId: superAdminUser.id,
      })
    ).rejects.toThrow(ModuleDependencyError);

    // Activar BILLING (CATALOG y CLIENTS ya están activos) -> OK
    await setTenantModuleEnabled({
      tenantId: tenantAId,
      moduleKey: "BILLING",
      enabled: true,
      actorUserId: superAdminUser.id,
    });

    // Ahora sí se puede activar COMMISSIONS
    await setTenantModuleEnabled({
      tenantId: tenantAId,
      moduleKey: "COMMISSIONS",
      enabled: true,
      actorUserId: superAdminUser.id,
    });

    await expect(requireModule(tenantAId, "COMMISSIONS")).resolves.toEqual({
      tenantId: tenantAId,
      moduleKey: "COMMISSIONS",
    });

    // Bloqueo total si el tenant pasa a inactivo
    await prisma.tenant.update({
      where: { id: tenantAId },
      data: { isActive: false },
    });
    await expect(requireModule(tenantAId, "CATALOG")).rejects.toThrow(
      TenantInactiveError
    );
    await expect(
      resolveTenantAccessForUser(ownerAUser, tenantASlug)
    ).rejects.toThrow(TenantInactiveError);

    await prisma.tenant.update({
      where: { id: tenantAId },
      data: { isActive: true },
    });
  });
});
