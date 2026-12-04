import { PrismaClient, type ModuleKey } from "@prisma/client";
import { hashPassword } from "../src/core/auth/password";
import { MODULE_KEYS } from "../src/core/modules/registry";

const prisma = new PrismaClient();

const DEMO_ENABLED_MODULES: ReadonlySet<ModuleKey> = new Set<ModuleKey>([
  "CATALOG",
  "CLIENTS",
  "AGENDA",
  "CLINICAL_RECORDS",
  "BILLING",
]);

async function main() {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_PROD_SEED !== "true"
  ) {
    throw new Error(
      "El seed está bloqueado en producción. Definí ALLOW_PROD_SEED=true solo si sabés lo que hacés."
    );
  }

  const superAdminEmail = (
    process.env.SEED_SUPER_ADMIN_EMAIL ?? "admin@esteticamodulos.local"
  )
    .trim()
    .toLowerCase();
  const superAdminPassword =
    process.env.SEED_SUPER_ADMIN_PASSWORD ?? "SuperAdmin123!";
  const superAdminName =
    process.env.SEED_SUPER_ADMIN_NAME ?? "Super Administrador";

  const demoOwnerEmail = (
    process.env.SEED_DEMO_OWNER_EMAIL ?? "duena@esteticademo.local"
  )
    .trim()
    .toLowerCase();
  const demoOwnerPassword =
    process.env.SEED_DEMO_OWNER_PASSWORD ?? "OwnerDemo123!";
  const demoOwnerName = process.env.SEED_DEMO_OWNER_NAME ?? "Laura Demo";

  const superAdminHash = await hashPassword(superAdminPassword);
  const superAdmin = await prisma.user.upsert({
    where: { email: superAdminEmail },
    create: {
      email: superAdminEmail,
      name: superAdminName,
      passwordHash: superAdminHash,
      isSuperAdmin: true,
      isActive: true,
    },
    update: {
      name: superAdminName,
      isSuperAdmin: true,
      isActive: true,
    },
  });

  const demoTenant = await prisma.tenant.upsert({
    where: { slug: "estetica-demo" },
    create: {
      name: "Estética Demo",
      slug: "estetica-demo",
      timezone: "America/Argentina/Buenos_Aires",
      currency: "ARS",
      isActive: true,
    },
    update: {
      name: "Estética Demo",
      timezone: "America/Argentina/Buenos_Aires",
      currency: "ARS",
      isActive: true,
    },
  });

  const demoOwnerHash = await hashPassword(demoOwnerPassword);
  const demoOwner = await prisma.user.upsert({
    where: { email: demoOwnerEmail },
    create: {
      email: demoOwnerEmail,
      name: demoOwnerName,
      passwordHash: demoOwnerHash,
      isSuperAdmin: false,
      isActive: true,
    },
    update: {
      name: demoOwnerName,
      isActive: true,
    },
  });

  await prisma.tenantMembership.upsert({
    where: {
      tenantId_userId: {
        tenantId: demoTenant.id,
        userId: demoOwner.id,
      },
    },
    create: {
      tenantId: demoTenant.id,
      userId: demoOwner.id,
      role: "OWNER",
      isActive: true,
    },
    update: {
      role: "OWNER",
      isActive: true,
    },
  });

  for (const moduleKey of MODULE_KEYS) {
    const enabled = DEMO_ENABLED_MODULES.has(moduleKey);
    await prisma.tenantModule.upsert({
      where: {
        tenantId_moduleKey: {
          tenantId: demoTenant.id,
          moduleKey,
        },
      },
      create: {
        tenantId: demoTenant.id,
        moduleKey,
        enabled,
      },
      update: {
        enabled,
      },
    });
  }

  const existingSeedAudit = await prisma.auditLog.findFirst({
    where: {
      tenantId: demoTenant.id,
      action: "SEED_INITIALIZED",
      entity: "Tenant",
      entityId: demoTenant.id,
    },
    select: { id: true },
  });

  if (!existingSeedAudit) {
    await prisma.auditLog.create({
      data: {
        tenantId: demoTenant.id,
        userId: superAdmin.id,
        action: "SEED_INITIALIZED",
        entity: "Tenant",
        entityId: demoTenant.id,
        metadata: {
          enabledModules: Array.from(DEMO_ENABLED_MODULES),
        },
      },
    });
  }

  console.log("Seed idempotente completado:");
  console.log(`  - SUPER_ADMIN: ${superAdmin.email}`);
  console.log(`  - Tenant Demo: ${demoTenant.name} (/t/${demoTenant.slug})`);
  console.log(`  - OWNER Demo:  ${demoOwner.email}`);
  console.log(
    `  - Módulos activos: ${Array.from(DEMO_ENABLED_MODULES).join(", ")}`
  );
}

main()
  .catch((error) => {
    console.error("Error ejecutando seed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
