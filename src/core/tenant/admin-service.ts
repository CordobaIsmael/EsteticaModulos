import type { ModuleKey } from "@prisma/client";
import { z } from "zod";
import { recordAuditLog } from "@/core/audit/service";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import { AppError, TenantNotFoundError } from "@/core/errors";
import {
  getTransitiveDependencies,
  MODULE_KEYS,
} from "@/core/modules/registry";
import { DEFAULT_TENANT_TIMEZONE, isValidTimeZone } from "@/shared/lib/date";
import { isValidSlug, normalizeSlug } from "@/shared/lib/slug";

export const createTenantWithOwnerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "El nombre de la estética debe tener al menos 2 caracteres.")
    .max(100, "El nombre no puede superar los 100 caracteres."),
  slug: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val ? normalizeSlug(val) : "")),
  timezone: z
    .string()
    .trim()
    .default(DEFAULT_TENANT_TIMEZONE)
    .refine(isValidTimeZone, "Timezone IANA inválido."),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "La moneda debe ser un código ISO de 3 letras (ej. ARS, USD).")
    .default("ARS"),
  ownerEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Ingresá un email válido para el dueño."),
  ownerName: z
    .string()
    .trim()
    .min(2, "El nombre del dueño debe tener al menos 2 caracteres.")
    .max(100),
  ownerPassword: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  initialModules: z
    .array(z.enum(MODULE_KEYS as [ModuleKey, ...ModuleKey[]]))
    .default(["CATALOG", "CLIENTS", "AGENDA"]),
});

export type CreateTenantWithOwnerInput = z.input<
  typeof createTenantWithOwnerSchema
>;

export async function createTenantWithOwner(params: {
  input: CreateTenantWithOwnerInput;
  actorUserId: string;
}) {
  const parsed = createTenantWithOwnerSchema.parse(params.input);
  const resolvedSlug = parsed.slug || normalizeSlug(parsed.name);

  if (!isValidSlug(resolvedSlug)) {
    throw new AppError(
      "El slug de la estética debe contener solo letras minúsculas, números y guiones.",
      400,
      "INVALID_SLUG"
    );
  }

  const enabledModulesSet = new Set<ModuleKey>();
  for (const mod of parsed.initialModules) {
    enabledModulesSet.add(mod);
    for (const dep of getTransitiveDependencies(mod)) {
      enabledModulesSet.add(dep);
    }
  }

  const existingSlug = await prisma.tenant.findUnique({
    where: { slug: resolvedSlug },
    select: { id: true },
  });
  if (existingSlug) {
    throw new AppError(
      `Ya existe una estética con el slug "${resolvedSlug}".`,
      409,
      "SLUG_TAKEN"
    );
  }

  const existingOwner = await prisma.user.findUnique({
    where: { email: parsed.ownerEmail },
    select: { id: true, email: true, name: true },
  });

  if (!existingOwner && (!parsed.ownerPassword || parsed.ownerPassword.length < 8)) {
    throw new AppError(
      "Para un usuario dueño nuevo debés definir una contraseña de al menos 8 caracteres.",
      400,
      "PASSWORD_REQUIRED"
    );
  }

  const passwordHash = existingOwner
    ? null
    : await hashPassword(parsed.ownerPassword!);

  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: parsed.name,
        slug: resolvedSlug,
        timezone: parsed.timezone,
        currency: parsed.currency,
        isActive: true,
      },
    });

    const ownerUser =
      existingOwner ??
      (await tx.user.create({
        data: {
          email: parsed.ownerEmail,
          name: parsed.ownerName,
          passwordHash: passwordHash!,
          isSuperAdmin: false,
          isActive: true,
        },
        select: { id: true, email: true, name: true },
      }));

    await tx.tenantMembership.create({
      data: {
        tenantId: tenant.id,
        userId: ownerUser.id,
        role: "OWNER",
        isActive: true,
      },
    });

    await tx.tenantModule.createMany({
      data: MODULE_KEYS.map((moduleKey) => ({
        tenantId: tenant.id,
        moduleKey,
        enabled: enabledModulesSet.has(moduleKey),
      })),
    });

    await recordAuditLog(
      {
        tenantId: tenant.id,
        userId: params.actorUserId,
        action: "TENANT_CREATED",
        entity: "Tenant",
        entityId: tenant.id,
        metadata: {
          slug: tenant.slug,
          timezone: tenant.timezone,
          currency: tenant.currency,
          ownerUserId: ownerUser.id,
          ownerEmail: ownerUser.email,
          enabledModules: Array.from(enabledModulesSet),
        },
      },
      tx
    );

    return { tenant, ownerUser };
  });
}

export async function toggleTenantActive(params: {
  tenantId: string;
  isActive: boolean;
  actorUserId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.tenant.findUnique({
      where: { id: params.tenantId },
      select: { id: true, slug: true, isActive: true },
    });

    if (!existing) {
      throw new TenantNotFoundError();
    }

    const updated = await tx.tenant.update({
      where: { id: params.tenantId },
      data: { isActive: params.isActive },
    });

    await recordAuditLog(
      {
        tenantId: updated.id,
        userId: params.actorUserId,
        action: params.isActive ? "TENANT_ACTIVATED" : "TENANT_DEACTIVATED",
        entity: "Tenant",
        entityId: updated.id,
        metadata: {
          slug: updated.slug,
          previousState: existing.isActive,
          newState: params.isActive,
        },
      },
      tx
    );

    return updated;
  });
}

export const assignOwnerSchema = z.object({
  tenantId: z.string().min(1),
  email: z.string().trim().toLowerCase().email("Ingresá un email válido."),
  name: z.string().trim().min(2, "Ingresá el nombre del dueño.").max(100),
  password: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export async function assignTenantOwner(params: {
  input: z.input<typeof assignOwnerSchema>;
  actorUserId: string;
}) {
  const parsed = assignOwnerSchema.parse(params.input);

  const tenant = await prisma.tenant.findUnique({
    where: { id: parsed.tenantId },
    select: { id: true, slug: true },
  });
  if (!tenant) {
    throw new TenantNotFoundError();
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: parsed.email },
    select: { id: true, email: true, name: true },
  });

  if (!existingUser && (!parsed.password || parsed.password.length < 8)) {
    throw new AppError(
      "Para un usuario nuevo debés definir una contraseña de al menos 8 caracteres.",
      400,
      "PASSWORD_REQUIRED"
    );
  }

  const passwordHash = existingUser
    ? null
    : await hashPassword(parsed.password!);

  return prisma.$transaction(async (tx) => {
    const user =
      existingUser ??
      (await tx.user.create({
        data: {
          email: parsed.email,
          name: parsed.name,
          passwordHash: passwordHash!,
          isSuperAdmin: false,
          isActive: true,
        },
        select: { id: true, email: true, name: true },
      }));

    const membership = await tx.tenantMembership.upsert({
      where: {
        tenantId_userId: {
          tenantId: tenant.id,
          userId: user.id,
        },
      },
      create: {
        tenantId: tenant.id,
        userId: user.id,
        role: "OWNER",
        isActive: true,
      },
      update: {
        role: "OWNER",
        isActive: true,
      },
    });

    await recordAuditLog(
      {
        tenantId: tenant.id,
        userId: params.actorUserId,
        action: "TENANT_OWNER_ASSIGNED",
        entity: "TenantMembership",
        entityId: membership.id,
        metadata: {
          tenantSlug: tenant.slug,
          ownerEmail: user.email,
          role: "OWNER",
        },
      },
      tx
    );

    return { user, membership };
  });
}
