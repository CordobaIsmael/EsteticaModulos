import { recordAuditLog } from "@/core/audit/service";
import { AppError, ValidationError } from "@/core/errors";
import {
  registerBillingAgendaHookProvider,
  registerBillingPacksBridgeProvider,
  type BillingAgendaHookProvider,
  type BillingPacksBridgeProvider,
} from "@/core/modules/contracts";
import {
  getClientWalletBalance,
  processPaymentLinesInTx,
} from "@/modules/billing/service";
import { bigintCentsToSafeNumber } from "@/shared/lib/money";

/**
 * Implementación desacoplada del hook AGENDA -> BILLING:
 * - onDepositConfirmed: registra Payment(kind: DEPOSIT) en la caja abierta (idempotente por appointmentId).
 * - onDepositConvertedToCredit: acredita ClientWalletTransaction (idempotente por appointmentId).
 */
export const billingAgendaHookProvider: BillingAgendaHookProvider = {
  async onDepositConfirmed(event, tx) {
    const existing = await tx.payment.findFirst({
      where: {
        tenantId: event.tenantId,
        appointmentId: event.appointmentId,
        kind: "DEPOSIT",
        voidedAt: null,
      },
      select: { id: true },
    });

    if (existing) {
      return;
    }

    const openSession = await tx.cashRegisterSession.findFirst({
      where: { tenantId: event.tenantId, status: "OPEN" },
      select: { id: true },
    });

    const payment = await tx.payment.create({
      data: {
        tenantId: event.tenantId,
        saleId: null,
        appointmentId: event.appointmentId,
        cashRegisterSessionId: openSession?.id ?? null,
        kind: "DEPOSIT",
        paymentMethod: event.paymentMethod,
        appliedToDebtCents: event.paidDepositCents,
        adjustmentBps: 0,
        adjustmentCents: 0n,
        collectedAmountCents: event.paidDepositCents,
        reference: event.reference ?? null,
        paidAt: event.paidAt ?? new Date(),
        recordedByUserId: event.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: event.tenantId,
        userId: event.actorUserId,
        action: "DEPOSIT_PAYMENT_RECORDED",
        entity: "Payment",
        entityId: payment.id,
        metadata: {
          appointmentId: event.appointmentId,
          collectedAmountCents: bigintCentsToSafeNumber(event.paidDepositCents),
          paymentMethod: event.paymentMethod,
          cashRegisterSessionId: openSession?.id ?? null,
        },
      },
      tx
    );
  },

  async onDepositConvertedToCredit(event, tx) {
    const existing = await tx.clientWalletTransaction.findFirst({
      where: {
        tenantId: event.tenantId,
        referenceType: "APPOINTMENT",
        referenceId: event.appointmentId,
        type: "DEPOSIT_EXCEPTION_CREDIT",
      },
      select: { id: true },
    });

    if (existing) {
      return;
    }

    const currentBalance = await getClientWalletBalance(
      event.tenantId,
      event.clientId,
      tx
    );
    const nextBalance = currentBalance + event.paidDepositCents;

    const walletTx = await tx.clientWalletTransaction.create({
      data: {
        tenantId: event.tenantId,
        clientId: event.clientId,
        type: "DEPOSIT_EXCEPTION_CREDIT",
        amountCents: event.paidDepositCents,
        balanceAfterCents: nextBalance,
        referenceType: "APPOINTMENT",
        referenceId: event.appointmentId,
        reason: event.reason,
        createdByUserId: event.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: event.tenantId,
        userId: event.actorUserId,
        action: "WALLET_CREDITED_FROM_DEPOSIT_EXCEPTION",
        entity: "ClientWalletTransaction",
        entityId: walletTx.id,
        metadata: {
          clientId: event.clientId,
          appointmentId: event.appointmentId,
          amountCents: bigintCentsToSafeNumber(event.paidDepositCents),
          balanceAfterCents: bigintCentsToSafeNumber(nextBalance),
        },
      },
      tx
    );
  },
};

/**
 * Puente desacoplado PACKS -> BILLING para emitir ventas de Packs y Gift Cards en Caja
 * con cobros combinados, descuentos/recargos y saldo a favor.
 */
export const billingPacksBridgeProvider: BillingPacksBridgeProvider = {
  async createPackOrVoucherSaleInTx(params, tx) {
    const discountCents =
      params.listPriceCents > params.agreedTotalCents
        ? params.listPriceCents - params.agreedTotalCents
        : 0n;

    const openSession = await tx.cashRegisterSession.findFirst({
      where: { tenantId: params.tenantId, status: "OPEN" },
      select: { id: true },
    });

    const sale = await tx.sale.create({
      data: {
        tenantId: params.tenantId,
        clientId: params.clientId,
        appointmentId: null,
        status: "OPEN",
        listSubtotalCents: params.listPriceCents,
        manualDiscountCents: 0n,
        netSubtotalCents: params.agreedTotalCents,
        appliedDepositCents: 0n,
        totalPaidAppliedCents: 0n,
        totalCollectedCents: 0n,
        balanceDueCents: params.agreedTotalCents,
        notes: params.notes,
        createdByUserId: params.actorUserId,
        items: {
          create: [
            {
              tenantId: params.tenantId,
              itemType: params.itemType,
              appointmentItemId: null,
              serviceId: params.serviceId,
              professionalId: params.professionalId,
              productId: null,
              description: params.description,
              quantity: 1,
              unitListPriceCents: params.listPriceCents,
              discountCents,
              netTotalCents: params.agreedTotalCents,
            },
          ],
        },
      },
    });

    const { totalAppliedNewCents, totalCollectedNewCents } =
      await processPaymentLinesInTx({
        tx,
        tenantId: params.tenantId,
        saleId: sale.id,
        clientId: params.clientId,
        remainingBalanceCents: params.agreedTotalCents,
        paymentLines: params.payments,
        openCashSessionId: openSession?.id ?? null,
        actorUserId: params.actorUserId,
        paidAt: params.paidAt,
      });

    const balanceDue = params.agreedTotalCents - totalAppliedNewCents;
    const status =
      balanceDue === 0n
        ? "PAID"
        : totalAppliedNewCents > 0n
          ? "PARTIALLY_PAID"
          : "OPEN";

    await tx.sale.update({
      where: { id: sale.id },
      data: {
        totalPaidAppliedCents: totalAppliedNewCents,
        totalCollectedCents: totalCollectedNewCents,
        balanceDueCents: balanceDue,
        status,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SALE_CREATED",
        entity: "Sale",
        entityId: sale.id,
        metadata: {
          itemType: params.itemType,
          netSubtotalCents: bigintCentsToSafeNumber(params.agreedTotalCents),
          totalPaidAppliedCents: bigintCentsToSafeNumber(totalAppliedNewCents),
          totalCollectedCents: bigintCentsToSafeNumber(totalCollectedNewCents),
          status,
        },
      },
      tx
    );

    return {
      saleId: sale.id,
      totalPaidAppliedCents: totalAppliedNewCents,
      totalCollectedCents: totalCollectedNewCents,
    };
  },

  async addPaymentToPackSaleInTx(params, tx) {
    const sale = await tx.sale.findFirst({
      where: { id: params.saleId, tenantId: params.tenantId },
    });
    if (!sale) {
      throw new AppError("Venta del pack no encontrada.", 404, "NOT_FOUND");
    }
    if (sale.status === "VOIDED" || sale.status === "PAID") {
      throw new ValidationError(
        "La venta asociada al pack ya está pagada o anulada."
      );
    }

    const openSession = await tx.cashRegisterSession.findFirst({
      where: { tenantId: params.tenantId, status: "OPEN" },
      select: { id: true },
    });

    const { totalAppliedNewCents, totalCollectedNewCents } =
      await processPaymentLinesInTx({
        tx,
        tenantId: params.tenantId,
        saleId: sale.id,
        clientId: sale.clientId,
        remainingBalanceCents: sale.balanceDueCents,
        paymentLines: params.payments,
        openCashSessionId: openSession?.id ?? null,
        actorUserId: params.actorUserId,
        paidAt: params.paidAt,
      });

    const nextBalance = sale.balanceDueCents - totalAppliedNewCents;
    const nextStatus = nextBalance === 0n ? "PAID" : "PARTIALLY_PAID";

    await tx.sale.update({
      where: { id: sale.id },
      data: {
        totalPaidAppliedCents: sale.totalPaidAppliedCents + totalAppliedNewCents,
        totalCollectedCents: sale.totalCollectedCents + totalCollectedNewCents,
        balanceDueCents: nextBalance,
        status: nextStatus,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SALE_PAYMENT_ADDED",
        entity: "Sale",
        entityId: sale.id,
        metadata: {
          appliedCents: bigintCentsToSafeNumber(totalAppliedNewCents),
          collectedCents: bigintCentsToSafeNumber(totalCollectedNewCents),
          status: nextStatus,
        },
      },
      tx
    );

    return {
      addedAppliedCents: totalAppliedNewCents,
      addedCollectedCents: totalCollectedNewCents,
    };
  },
};

let initialized = false;

export function ensureBillingAgendaHookRegistered(): void {
  if (!initialized) {
    registerBillingAgendaHookProvider(billingAgendaHookProvider);
    registerBillingPacksBridgeProvider(billingPacksBridgeProvider);
    initialized = true;
  }
}

export const ensureBillingProvidersRegistered = ensureBillingAgendaHookRegistered;
