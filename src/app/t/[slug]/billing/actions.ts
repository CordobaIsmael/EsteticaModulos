"use server";

import type { ExpenseCategory, PaymentMethodCode, SaleItemType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { ensureBillingProvidersRegistered } from "@/modules/billing/provider";
import {
  addPaymentToSale,
  closeCashRegisterSession,
  createExpense,
  createManualWalletAdjustment,
  createSaleWithPayments,
  getClientWalletHistory,
  openCashRegisterSession,
  updatePaymentMethodConfig,
  voidExpense,
  voidSale,
} from "@/modules/billing/service";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import { bigintCentsToSafeNumber, parseMajorToCents } from "@/shared/lib/money";
import type { ActionResult } from "@/shared/types";

function toError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues[0]?.message ?? "Datos inválidos.";
  }
  if (error instanceof AppError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "No se pudo completar la operación de caja.";
}

async function guardBilling(slug: string, ownerOnly = false) {
  ensureBillingProvidersRegistered();
  ensurePacksProvidersRegistered();
  ensureInventoryProvidersRegistered();
  const access = await requireTenantAccess(slug, {
    roles: ownerOnly ? ["OWNER"] : ["OWNER", "RECEPTIONIST"],
  });
  await requireModule(access.tenant.id, "BILLING");
  return access;
}

function revalidateBilling(slug: string) {
  revalidatePath(`/t/${slug}/billing`);
  revalidatePath(`/t/${slug}/agenda`);
  revalidatePath(`/t/${slug}/clients`);
  revalidatePath(`/t/${slug}/packs`);
  revalidatePath(`/t/${slug}/inventory`);
}

export async function openCashRegisterAction(
  slug: string,
  openingCashMajor: string
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug);
    const openingCashCents = bigintCentsToSafeNumber(
      parseMajorToCents(openingCashMajor || "0")
    );
    await openCashRegisterSession({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: { openingCashCents },
    });
    revalidateBilling(slug);
    return { ok: true, message: "Caja diaria abierta." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function closeCashRegisterAction(
  slug: string,
  payload: {
    sessionId: string;
    countedCashMajor: string;
    closingNotes?: string | null;
  }
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug);
    const countedCashCents = bigintCentsToSafeNumber(
      parseMajorToCents(payload.countedCashMajor || "0")
    );
    await closeCashRegisterSession({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        sessionId: payload.sessionId,
        countedCashCents,
        closingNotes: payload.closingNotes ?? null,
      },
    });
    revalidateBilling(slug);
    return { ok: true, message: "Cierre de caja registrado con éxito." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createSaleAction(
  slug: string,
  payload: {
    clientId?: string | null;
    appointmentId?: string | null;
    packCoverages?: Record<string, string>;
    items: Array<{
      itemType: SaleItemType;
      productId?: string | null;
      professionalId?: string | null;
      description: string;
      quantity: number;
      unitListPriceMajor: string;
      discountMajor?: string;
    }>;
    manualDiscountMajor?: string;
    payments: Array<{
      paymentMethod: PaymentMethodCode;
      appliedToDebtMajor: string;
      adjustmentBps?: number;
      reference?: string | null;
    }>;
    markAppointmentCompleted?: boolean;
    notes?: string | null;
  }
): Promise<ActionResult<{ saleId: string }>> {
  try {
    const access = await guardBilling(slug);

    const parsedItems = payload.items.map((it) => ({
      itemType: it.itemType,
      productId: it.productId || null,
      professionalId: it.professionalId || null,
      description: it.description,
      quantity: it.quantity,
      unitListPriceCents: bigintCentsToSafeNumber(
        parseMajorToCents(it.unitListPriceMajor)
      ),
      discountCents:
        it.discountMajor && it.discountMajor.trim() !== ""
          ? bigintCentsToSafeNumber(parseMajorToCents(it.discountMajor))
          : 0,
    }));

    const parsedPayments = payload.payments
      .filter((p) => p.appliedToDebtMajor.trim() !== "")
      .map((p) => ({
        paymentMethod: p.paymentMethod,
        appliedToDebtCents: bigintCentsToSafeNumber(
          parseMajorToCents(p.appliedToDebtMajor)
        ),
        adjustmentBps: p.adjustmentBps,
        reference: p.reference ?? null,
      }));

    const manualDiscountCents =
      payload.manualDiscountMajor && payload.manualDiscountMajor.trim() !== ""
        ? bigintCentsToSafeNumber(parseMajorToCents(payload.manualDiscountMajor))
        : 0;

    const sale = await createSaleWithPayments({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        clientId: payload.clientId ?? null,
        appointmentId: payload.appointmentId ?? null,
        packCoverages: payload.packCoverages ?? {},
        items: parsedItems,
        manualDiscountCents,
        payments: parsedPayments,
        markAppointmentCompleted: payload.markAppointmentCompleted ?? true,
        notes: payload.notes ?? null,
      },
    });

    revalidateBilling(slug);
    return {
      ok: true,
      message:
        sale.status === "PAID"
          ? "Cobro registrado y saldado."
          : "Venta registrada con saldo pendiente.",
      data: { saleId: sale.id },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function addPaymentToSaleAction(
  slug: string,
  payload: {
    saleId: string;
    paymentMethod: PaymentMethodCode;
    appliedToDebtMajor: string;
    adjustmentBps?: number;
    reference?: string | null;
  }
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug);
    const appliedToDebtCents = bigintCentsToSafeNumber(
      parseMajorToCents(payload.appliedToDebtMajor)
    );
    await addPaymentToSale({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        saleId: payload.saleId,
        payments: [
          {
            paymentMethod: payload.paymentMethod,
            appliedToDebtCents,
            adjustmentBps: payload.adjustmentBps,
            reference: payload.reference ?? null,
          },
        ],
      },
    });
    revalidateBilling(slug);
    return { ok: true, message: "Pago aplicado a la venta." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function voidSaleAction(
  slug: string,
  saleId: string,
  reason: string
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug, true);
    await voidSale({
      tenantId: access.tenant.id,
      saleId,
      actorUserId: access.user.id,
      actorRole: access.role,
      reason,
    });
    revalidateBilling(slug);
    return { ok: true, message: "Venta anulada y auditada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createExpenseAction(
  slug: string,
  formData: FormData
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug);
    const category = String(formData.get("category") ?? "OTHER") as ExpenseCategory;
    const description = String(formData.get("description") ?? "");
    const amountMajor = String(formData.get("amountMajor") ?? "");
    const paymentMethod = String(
      formData.get("paymentMethod") ?? "CASH"
    ) as PaymentMethodCode;
    const file = formData.get("receiptFile");

    let filePayload: {
      body: Buffer;
      contentType: string;
      sizeBytes: number;
    } | null = null;
    if (file instanceof File && file.size > 0) {
      filePayload = {
        body: Buffer.from(await file.arrayBuffer()),
        contentType: file.type,
        sizeBytes: file.size,
      };
    }

    const amountCents = bigintCentsToSafeNumber(parseMajorToCents(amountMajor));

    await createExpense({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        category,
        description,
        amountCents,
        paymentMethod,
      },
      file: filePayload,
    });

    revalidateBilling(slug);
    return { ok: true, message: "Gasto registrado en caja." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function voidExpenseAction(
  slug: string,
  expenseId: string,
  reason: string
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug, true);
    await voidExpense({
      tenantId: access.tenant.id,
      expenseId,
      actorUserId: access.user.id,
      actorRole: access.role,
      reason,
    });
    revalidateBilling(slug);
    return { ok: true, message: "Gasto anulado." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function updatePaymentMethodConfigAction(
  slug: string,
  payload: {
    code: PaymentMethodCode;
    label: string;
    defaultAdjustmentBps: number;
    allowManualAdjustmentOverride: boolean;
    isActive: boolean;
  }
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug, true);
    await updatePaymentMethodConfig({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: payload,
    });
    revalidateBilling(slug);
    return { ok: true, message: `Medio "${payload.label}" actualizado.` };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function getClientWalletHistoryAction(
  slug: string,
  clientId: string
): Promise<
  ActionResult<Awaited<ReturnType<typeof getClientWalletHistory>>>
> {
  try {
    const access = await guardBilling(slug);
    const data = await getClientWalletHistory({
      tenantId: access.tenant.id,
      clientId,
      actorRole: access.role,
    });
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function manualWalletAdjustmentAction(
  slug: string,
  payload: {
    clientId: string;
    direction: "CREDIT" | "DEBIT";
    amountMajor: string;
    reason: string;
  }
): Promise<ActionResult> {
  try {
    const access = await guardBilling(slug, true);
    const amountCents = bigintCentsToSafeNumber(
      parseMajorToCents(payload.amountMajor)
    );
    await createManualWalletAdjustment({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        clientId: payload.clientId,
        direction: payload.direction,
        amountCents,
        reason: payload.reason,
      },
    });
    revalidateBilling(slug);
    return { ok: true, message: "Saldo a favor actualizado y auditado." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}
