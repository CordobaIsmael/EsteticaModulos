"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  approveSettlement,
  createCommissionRule,
  createSettlement,
  deleteCommissionRule,
  markSettlementPaid,
  updateCommissionPolicy,
  updateCommissionRule,
  voidSettlement,
} from "@/modules/commissions/service";

export type ActionResult<T = null> =
  | { ok: true; message?: string; data: T }
  | { ok: false; error: string };

function formatError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues[0]?.message ?? "Revisá los campos del formulario.";
  }
  if (error instanceof AppError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "No se pudo completar la operación de comisiones.";
}

async function guardCommissions(slug: string) {
  const access = await requireTenantAccess(slug, { roles: ["OWNER"] });
  await requireModule(access.tenant.id, "COMMISSIONS");
  return access;
}

function revalidateCommissions(slug: string) {
  revalidatePath(`/t/${slug}/commissions`);
  revalidatePath(`/t/${slug}/dashboard`);
  revalidatePath(`/t/${slug}/billing`);
}

export async function updateCommissionPolicyAction(
  slug: string,
  input: unknown
): Promise<ActionResult<null>> {
  try {
    const access = await guardCommissions(slug);
    await updateCommissionPolicy({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Política de comisiones actualizada.",
      data: null,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function createCommissionRuleAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardCommissions(slug);
    const created = await createCommissionRule({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Regla de comisión creada.",
      data: { id: created.id },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function updateCommissionRuleAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardCommissions(slug);
    const updated = await updateCommissionRule({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Regla de comisión actualizada.",
      data: { id: updated.id },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function deleteCommissionRuleAction(
  slug: string,
  ruleId: string
): Promise<ActionResult<null>> {
  try {
    const access = await guardCommissions(slug);
    await deleteCommissionRule({
      tenantId: access.tenant.id,
      ruleId,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Regla eliminada.",
      data: null,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function createSettlementAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardCommissions(slug);
    const created = await createSettlement({
      tenantId: access.tenant.id,
      timezone: access.tenant.timezone,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: `Liquidación generada para ${created.professional.name} (${created.items.length} ítems).`,
      data: { id: created.id },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function approveSettlementAction(
  slug: string,
  settlementId: string
): Promise<ActionResult<null>> {
  try {
    const access = await guardCommissions(slug);
    await approveSettlement({
      tenantId: access.tenant.id,
      settlementId,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Liquidación aprobada.",
      data: null,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function markSettlementPaidAction(
  slug: string,
  input: unknown
): Promise<ActionResult<null>> {
  try {
    const access = await guardCommissions(slug);
    await markSettlementPaid({
      tenantId: access.tenant.id,
      timezone: access.tenant.timezone,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Liquidación marcada como pagada.",
      data: null,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function voidSettlementAction(
  slug: string,
  input: unknown
): Promise<ActionResult<null>> {
  try {
    const access = await guardCommissions(slug);
    await voidSettlement({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateCommissions(slug);
    return {
      ok: true,
      message: "Liquidación anulada y sus ítems fueron liberados para reliquidar.",
      data: null,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}
