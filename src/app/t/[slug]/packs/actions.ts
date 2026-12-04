"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { ensureBillingProvidersRegistered } from "@/modules/billing/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import {
  buildGiftCardWhatsAppLink,
  cancelClientPack,
  consumePackSession,
  createPackTemplate,
  issueGiftCard,
  lookupGiftCardByCode,
  payClientPackBalance,
  reversePackSessionConsumption,
  sellClientPack,
  updatePackTemplate,
  voidGiftCard,
} from "@/modules/packs/service";

export type ActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function formatActionError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues[0]?.message ?? "Revisá los campos del formulario.";
  }
  if (error instanceof AppError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Ocurrió un error inesperado.";
}

async function getPacksContext(slug: string, ownerOnly = false) {
  ensureBillingProvidersRegistered();
  ensurePacksProvidersRegistered();

  const access = await requireTenantAccess(slug, {
    roles: ownerOnly ? ["OWNER"] : ["OWNER", "RECEPTIONIST"],
  });
  await requireModule(access.tenant.id, "PACKS");
  return access;
}

export async function createPackTemplateAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await getPacksContext(slug, true);
    const created = await createPackTemplate({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function updatePackTemplateAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await getPacksContext(slug, true);
    const updated = await updatePackTemplate({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    return { ok: true, data: { id: updated.id } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function sellClientPackAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ clientPackId: string; saleId: string | null }>> {
  try {
    const access = await getPacksContext(slug);
    const res = await sellClientPack({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    revalidatePath(`/t/${slug}/billing`);
    revalidatePath(`/t/${slug}/clients`);
    return {
      ok: true,
      data: { clientPackId: res.clientPack.id, saleId: res.saleId },
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function payClientPackBalanceAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ clientPackId: string }>> {
  try {
    const access = await getPacksContext(slug);
    const updated = await payClientPackBalance({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    revalidatePath(`/t/${slug}/billing`);
    revalidatePath(`/t/${slug}/clients`);
    return { ok: true, data: { clientPackId: updated.id } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function consumePackSessionAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ consumptionId: string; sessionNumber: number }>> {
  try {
    const access = await getPacksContext(slug);
    const res = await consumePackSession({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/billing`);
    revalidatePath(`/t/${slug}/clients`);
    return {
      ok: true,
      data: {
        consumptionId: res.consumption.id,
        sessionNumber: res.consumption.sessionNumber,
      },
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function reversePackConsumptionAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ consumptionId: string }>> {
  try {
    const access = await getPacksContext(slug, true);
    const res = await reversePackSessionConsumption({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/billing`);
    return { ok: true, data: { consumptionId: res.consumption.id } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function cancelClientPackAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ clientPackId: string }>> {
  try {
    const access = await getPacksContext(slug, true);
    const updated = await cancelClientPack({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    revalidatePath(`/t/${slug}/clients`);
    return { ok: true, data: { clientPackId: updated.id } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function issueGiftCardAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string; code: string; saleId: string | null }>> {
  try {
    const access = await getPacksContext(slug);
    const res = await issueGiftCard({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    revalidatePath(`/t/${slug}/billing`);
    return {
      ok: true,
      data: {
        id: res.giftCard.id,
        code: res.giftCard.code,
        saleId: res.saleId,
      },
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function lookupGiftCardAction(
  slug: string,
  code: string
): Promise<ActionResult<Awaited<ReturnType<typeof lookupGiftCardByCode>>>> {
  try {
    const access = await getPacksContext(slug);
    const card = await lookupGiftCardByCode({
      tenantId: access.tenant.id,
      actorRole: access.role,
      code,
    });
    return { ok: true, data: card };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function buildGiftCardWhatsAppAction(
  slug: string,
  giftCardId: string,
  overridePhone?: string
): Promise<ActionResult<{ url: string; message: string }>> {
  try {
    const access = await getPacksContext(slug);
    const res = await buildGiftCardWhatsAppLink({
      tenantId: access.tenant.id,
      actorRole: access.role,
      giftCardId,
      overridePhone,
    });
    return { ok: true, data: { url: res.url, message: res.message } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function voidGiftCardAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await getPacksContext(slug, true);
    const updated = await voidGiftCard({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/packs`);
    return { ok: true, data: { id: updated.id } };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}
