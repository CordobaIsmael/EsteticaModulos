import { recordAuditLog } from "@/core/audit/service";
import {
  registerBillingAgendaHookProvider,
  type BillingAgendaHookProvider,
} from "@/core/modules/contracts";
import { getClientWalletBalance } from "@/modules/billing/service";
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

let initialized = false;

export function ensureBillingAgendaHookRegistered(): void {
  if (!initialized) {
    registerBillingAgendaHookProvider(billingAgendaHookProvider);
    initialized = true;
  }
}
