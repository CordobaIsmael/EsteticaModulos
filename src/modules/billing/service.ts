import { randomUUID } from "node:crypto";
import type {
  ExpenseCategory,
  PaymentMethodCode,
  Prisma,
  Role,
  SaleItemType,
} from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError, ValidationError } from "@/core/errors";
import {
  consumePackForAppointmentItemInTx,
  deductInventoryForSaleInTx,
  getActivePackCoverageForAppointmentItems,
  notifyInventoryAppointmentItemCompletedInTx,
  redeemGiftCardForSalePaymentInTx,
  restoreInventoryForVoidedSaleInTx,
  reverseGiftCardRedemptionsForSaleInTx,
  syncPackPaidCentsForSaleInTx,
} from "@/core/modules/contracts";
import { getStorageProvider } from "@/core/storage";
import { validateProofFile } from "@/core/storage/validation";
import {
  DEFAULT_PAYMENT_METHOD_CONFIGS,
  isRealCashflowMethod,
  REAL_CASHFLOW_PAYMENT_METHODS,
} from "@/modules/billing/constants";
import { computePaymentAmounts } from "@/modules/billing/math";
import {
  addPaymentToSaleSchema,
  closeCashRegisterSchema,
  createExpenseSchema,
  createSaleSchema,
  manualWalletAdjustmentSchema,
  openCashRegisterSchema,
  updatePaymentMethodConfigSchema,
  voidReasonSchema,
} from "@/modules/billing/schemas";
import {
  allocateCentsByWeights,
  bigintCentsToSafeNumber,
  numberCentsToBigInt,
} from "@/shared/lib/money";

// ============================================================================
// PERMISOS POR ROL EN BILLING (ESTRICTOS)
// ============================================================================

export function assertBillingAccess(role: Role): void {
  if (role === "PROFESSIONAL") {
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso al módulo de Caja y Facturación."
    );
  }
}

export function assertBillingOwnerOnly(role: Role): void {
  if (role !== "OWNER") {
    throw new ForbiddenError(
      "Esta operación de Caja es exclusiva para el dueño (OWNER)."
    );
  }
}

// ============================================================================
// PAYMENT METHOD CONFIGS
// ============================================================================

export async function getOrCreatePaymentMethodConfigs(
  tenantId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  const existing = await tx.paymentMethodConfig.findMany({
    where: { tenantId },
    orderBy: { code: "asc" },
  });

  if (existing.length < DEFAULT_PAYMENT_METHOD_CONFIGS.length) {
    const existingCodes = new Set(existing.map((c) => c.code));
    const missing = DEFAULT_PAYMENT_METHOD_CONFIGS.filter(
      (d) => !existingCodes.has(d.code)
    );
    if (missing.length > 0) {
      await tx.paymentMethodConfig.createMany({
        skipDuplicates: true,
        data: missing.map((m) => ({
          tenantId,
          ...m,
        })),
      });
    }
    return tx.paymentMethodConfig.findMany({
      where: { tenantId },
      orderBy: { code: "asc" },
    });
  }

  return existing;
}

export async function updatePaymentMethodConfig(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertBillingOwnerOnly(params.actorRole);
  const data = updatePaymentMethodConfigSchema.parse(params.input);

  const isNonCashflow = !isRealCashflowMethod(data.code);
  const resolvedBps = isNonCashflow ? 0 : data.defaultAdjustmentBps;
  const resolvedOverride = isNonCashflow
    ? false
    : data.allowManualAdjustmentOverride;

  return prisma.$transaction(async (tx) => {
    await getOrCreatePaymentMethodConfigs(params.tenantId, tx);

    const updated = await tx.paymentMethodConfig.update({
      where: {
        tenantId_code: { tenantId: params.tenantId, code: data.code },
      },
      data: {
        label: data.label,
        defaultAdjustmentBps: resolvedBps,
        allowManualAdjustmentOverride: resolvedOverride,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "PAYMENT_METHOD_CONFIG_UPDATED",
        entity: "PaymentMethodConfig",
        entityId: updated.id,
        metadata: {
          code: updated.code,
          defaultAdjustmentBps: updated.defaultAdjustmentBps,
          isActive: updated.isActive,
        },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// CLIENT WALLET (SALDO A FAVOR)
// ============================================================================

export async function getClientWalletBalance(
  tenantId: string,
  clientId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
): Promise<bigint> {
  const latest = await tx.clientWalletTransaction.findFirst({
    where: { tenantId, clientId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { balanceAfterCents: true },
  });
  return latest?.balanceAfterCents ?? 0n;
}

export async function getClientWalletBalancesMap(
  tenantId: string,
  clientIds: readonly string[]
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (clientIds.length === 0) return result;

  const grouped = await prisma.clientWalletTransaction.groupBy({
    by: ["clientId"],
    where: {
      tenantId,
      clientId: { in: Array.from(new Set(clientIds)) },
    },
    _sum: { amountCents: true },
  });

  for (const row of grouped) {
    result.set(
      row.clientId,
      bigintCentsToSafeNumber(row._sum.amountCents ?? 0n)
    );
  }
  return result;
}

export async function getClientWalletHistory(params: {
  tenantId: string;
  clientId: string;
  actorRole: Role;
}) {
  assertBillingAccess(params.actorRole);

  const client = await prisma.client.findFirst({
    where: { id: params.clientId, tenantId: params.tenantId },
    select: { id: true },
  });
  if (!client) {
    throw new AppError("Clienta no encontrada.", 404, "NOT_FOUND");
  }

  const [balance, transactions] = await Promise.all([
    getClientWalletBalance(params.tenantId, params.clientId),
    prisma.clientWalletTransaction.findMany({
      where: { tenantId: params.tenantId, clientId: params.clientId },
      include: { createdByUser: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    }),
  ]);

  return {
    balanceCents: bigintCentsToSafeNumber(balance),
    transactions: transactions.map((t) => ({
      id: t.id,
      type: t.type,
      amountCents: bigintCentsToSafeNumber(t.amountCents),
      balanceAfterCents: bigintCentsToSafeNumber(t.balanceAfterCents),
      referenceType: t.referenceType,
      referenceId: t.referenceId,
      reason: t.reason,
      createdByName: t.createdByUser.name,
      createdAtIso: t.createdAt.toISOString(),
    })),
  };
}

export async function createManualWalletAdjustment(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertBillingOwnerOnly(params.actorRole);
  const data = manualWalletAdjustmentSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const client = await tx.client.findFirst({
      where: { id: data.clientId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!client) {
      throw new AppError("Clienta no encontrada.", 404, "NOT_FOUND");
    }

    const currentBalance = await getClientWalletBalance(
      params.tenantId,
      data.clientId,
      tx
    );
    const delta =
      data.direction === "CREDIT"
        ? numberCentsToBigInt(data.amountCents)
        : -numberCentsToBigInt(data.amountCents);
    const nextBalance = currentBalance + delta;

    if (nextBalance < 0n) {
      throw new ValidationError(
        "El débito manual supera el saldo a favor disponible de la clienta."
      );
    }

    const entry = await tx.clientWalletTransaction.create({
      data: {
        tenantId: params.tenantId,
        clientId: data.clientId,
        type: data.direction === "CREDIT" ? "MANUAL_CREDIT" : "MANUAL_DEBIT",
        amountCents: delta,
        balanceAfterCents: nextBalance,
        referenceType: "MANUAL",
        referenceId: null,
        reason: data.reason,
        createdByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action:
          data.direction === "CREDIT"
            ? "WALLET_MANUAL_CREDIT"
            : "WALLET_MANUAL_DEBIT",
        entity: "ClientWalletTransaction",
        entityId: entry.id,
        metadata: {
          clientId: data.clientId,
          amountCents: data.amountCents,
          balanceAfterCents: bigintCentsToSafeNumber(nextBalance),
          reason: data.reason,
        },
      },
      tx
    );

    return entry;
  });
}

// ============================================================================
// CASH REGISTER SESSION (APERTURA, RESUMEN EN VIVO Y CIERRE)
// ============================================================================

export interface CashRegisterSummaryDTO {
  openingCashCents: number;
  totalRealCollectedCents: number;
  totalCashInCents: number;
  totalExpensesCents: number;
  cashExpensesCents: number;
  expectedCashCents: number;
  clientCreditRedeemedCents: number;
  voucherRedeemedCents: number;
  byPaymentMethod: Record<PaymentMethodCode, number>;
  byConcept: {
    servicesCents: number;
    productsCents: number;
    packsCents: number;
    vouchersCents: number;
    otherCents: number;
    depositsReceivedCents: number;
  };
  expensesByCategory: Record<ExpenseCategory, number>;
  expensesByMethod: Record<PaymentMethodCode, number>;
  paymentsCount: number;
  expensesCount: number;
}

function createEmptyMethodTotals(): Record<PaymentMethodCode, bigint> {
  return {
    CASH: 0n,
    TRANSFER: 0n,
    MERCADO_PAGO_QR: 0n,
    DEBIT: 0n,
    CREDIT: 0n,
    CLIENT_CREDIT: 0n,
    VOUCHER: 0n,
  };
}

function createEmptyExpenseCategoryTotals(): Record<ExpenseCategory, bigint> {
  return {
    SUPPLIES: 0n,
    COFFEE_SNACKS: 0n,
    DISPOSABLES: 0n,
    EQUIPMENT_MAINTENANCE: 0n,
    UTILITIES: 0n,
    OTHER: 0n,
  };
}

function aggregatePaymentsAndExpenses(params: {
  openingCashCents: bigint;
  payments: Array<{
    kind: "SALE_PAYMENT" | "DEPOSIT";
    paymentMethod: PaymentMethodCode;
    appliedToDebtCents: bigint;
    collectedAmountCents: bigint;
    sale: {
      items: Array<{ itemType: SaleItemType; netTotalCents: bigint }>;
    } | null;
  }>;
  expenses: Array<{
    category: ExpenseCategory;
    paymentMethod: PaymentMethodCode;
    amountCents: bigint;
  }>;
}): CashRegisterSummaryDTO {
  const byMethod = createEmptyMethodTotals();
  let totalRealCollected = 0n;
  let clientCreditRedeemed = 0n;
  let voucherRedeemed = 0n;

  let servicesCents = 0n;
  let productsCents = 0n;
  let packsCents = 0n;
  let vouchersCents = 0n;
  let otherCents = 0n;
  let depositsReceivedCents = 0n;

  for (const p of params.payments) {
    if (p.paymentMethod === "CLIENT_CREDIT") {
      clientCreditRedeemed += p.appliedToDebtCents;
      byMethod.CLIENT_CREDIT += p.appliedToDebtCents;
      continue;
    }
    if (p.paymentMethod === "VOUCHER") {
      voucherRedeemed += p.appliedToDebtCents;
      byMethod.VOUCHER += p.appliedToDebtCents;
      continue;
    }

    byMethod[p.paymentMethod] += p.collectedAmountCents;
    totalRealCollected += p.collectedAmountCents;

    if (p.kind === "DEPOSIT") {
      depositsReceivedCents += p.collectedAmountCents;
    } else if (p.sale && p.sale.items.length > 0) {
      const weights = p.sale.items.map((it) =>
        Math.max(1, bigintCentsToSafeNumber(it.netTotalCents))
      );
      const allocated = allocateCentsByWeights(p.collectedAmountCents, weights);
      p.sale.items.forEach((it, idx) => {
        const share = allocated[idx] ?? 0n;
        switch (it.itemType) {
          case "SERVICE":
            servicesCents += share;
            break;
          case "PRODUCT":
            productsCents += share;
            break;
          case "PACK":
            packsCents += share;
            break;
          case "VOUCHER":
            vouchersCents += share;
            break;
          default:
            otherCents += share;
            break;
        }
      });
    } else {
      otherCents += p.collectedAmountCents;
    }
  }

  const expensesByCategory = createEmptyExpenseCategoryTotals();
  const expensesByMethod = createEmptyMethodTotals();
  let totalExpenses = 0n;

  for (const exp of params.expenses) {
    totalExpenses += exp.amountCents;
    expensesByCategory[exp.category] += exp.amountCents;
    expensesByMethod[exp.paymentMethod] += exp.amountCents;
  }

  const cashInCents = byMethod.CASH;
  const cashExpensesCents = expensesByMethod.CASH;
  const expectedCashCents =
    params.openingCashCents + cashInCents - cashExpensesCents;

  return {
    openingCashCents: bigintCentsToSafeNumber(params.openingCashCents),
    totalRealCollectedCents: bigintCentsToSafeNumber(totalRealCollected),
    totalCashInCents: bigintCentsToSafeNumber(cashInCents),
    totalExpensesCents: bigintCentsToSafeNumber(totalExpenses),
    cashExpensesCents: bigintCentsToSafeNumber(cashExpensesCents),
    expectedCashCents: bigintCentsToSafeNumber(expectedCashCents),
    clientCreditRedeemedCents: bigintCentsToSafeNumber(clientCreditRedeemed),
    voucherRedeemedCents: bigintCentsToSafeNumber(voucherRedeemed),
    byPaymentMethod: {
      CASH: bigintCentsToSafeNumber(byMethod.CASH),
      TRANSFER: bigintCentsToSafeNumber(byMethod.TRANSFER),
      MERCADO_PAGO_QR: bigintCentsToSafeNumber(byMethod.MERCADO_PAGO_QR),
      DEBIT: bigintCentsToSafeNumber(byMethod.DEBIT),
      CREDIT: bigintCentsToSafeNumber(byMethod.CREDIT),
      CLIENT_CREDIT: bigintCentsToSafeNumber(byMethod.CLIENT_CREDIT),
      VOUCHER: bigintCentsToSafeNumber(byMethod.VOUCHER),
    },
    byConcept: {
      servicesCents: bigintCentsToSafeNumber(servicesCents),
      productsCents: bigintCentsToSafeNumber(productsCents),
      packsCents: bigintCentsToSafeNumber(packsCents),
      vouchersCents: bigintCentsToSafeNumber(vouchersCents),
      otherCents: bigintCentsToSafeNumber(otherCents),
      depositsReceivedCents: bigintCentsToSafeNumber(depositsReceivedCents),
    },
    expensesByCategory: {
      SUPPLIES: bigintCentsToSafeNumber(expensesByCategory.SUPPLIES),
      COFFEE_SNACKS: bigintCentsToSafeNumber(expensesByCategory.COFFEE_SNACKS),
      DISPOSABLES: bigintCentsToSafeNumber(expensesByCategory.DISPOSABLES),
      EQUIPMENT_MAINTENANCE: bigintCentsToSafeNumber(
        expensesByCategory.EQUIPMENT_MAINTENANCE
      ),
      UTILITIES: bigintCentsToSafeNumber(expensesByCategory.UTILITIES),
      OTHER: bigintCentsToSafeNumber(expensesByCategory.OTHER),
    },
    expensesByMethod: {
      CASH: bigintCentsToSafeNumber(expensesByMethod.CASH),
      TRANSFER: bigintCentsToSafeNumber(expensesByMethod.TRANSFER),
      MERCADO_PAGO_QR: bigintCentsToSafeNumber(
        expensesByMethod.MERCADO_PAGO_QR
      ),
      DEBIT: bigintCentsToSafeNumber(expensesByMethod.DEBIT),
      CREDIT: bigintCentsToSafeNumber(expensesByMethod.CREDIT),
      CLIENT_CREDIT: 0,
      VOUCHER: 0,
    },
    paymentsCount: params.payments.length,
    expensesCount: params.expenses.length,
  };
}

export async function openCashRegisterSession(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertBillingAccess(params.actorRole);
  const data = openCashRegisterSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const alreadyOpen = await tx.cashRegisterSession.findFirst({
      where: { tenantId: params.tenantId, status: "OPEN" },
      select: { id: true },
    });
    if (alreadyOpen) {
      throw new AppError(
        "Ya existe una caja abierta para esta estética. Cerrala antes de abrir una nueva.",
        409,
        "CASH_REGISTER_ALREADY_OPEN"
      );
    }

    const session = await tx.cashRegisterSession.create({
      data: {
        tenantId: params.tenantId,
        status: "OPEN",
        openedByUserId: params.actorUserId,
        openingCashCents: numberCentsToBigInt(data.openingCashCents),
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CASH_REGISTER_OPENED",
        entity: "CashRegisterSession",
        entityId: session.id,
        metadata: { openingCashCents: data.openingCashCents },
      },
      tx
    );

    return session;
  });
}

export async function computeCashRegisterSummary(
  tenantId: string,
  sessionId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
): Promise<CashRegisterSummaryDTO> {
  const session = await tx.cashRegisterSession.findFirst({
    where: { id: sessionId, tenantId },
    select: { id: true, openingCashCents: true },
  });
  if (!session) {
    throw new AppError("Sesión de caja no encontrada.", 404, "NOT_FOUND");
  }

  const [payments, expenses] = await Promise.all([
    tx.payment.findMany({
      where: {
        tenantId,
        cashRegisterSessionId: session.id,
        voidedAt: null,
      },
      include: {
        sale: {
          select: {
            items: { select: { itemType: true, netTotalCents: true } },
          },
        },
      },
    }),
    tx.expense.findMany({
      where: {
        tenantId,
        cashRegisterSessionId: session.id,
        voidedAt: null,
      },
      select: {
        category: true,
        paymentMethod: true,
        amountCents: true,
      },
    }),
  ]);

  return aggregatePaymentsAndExpenses({
    openingCashCents: session.openingCashCents,
    payments,
    expenses,
  });
}

export async function closeCashRegisterSession(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertBillingAccess(params.actorRole);
  const data = closeCashRegisterSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const session = await tx.cashRegisterSession.findFirst({
      where: { id: data.sessionId, tenantId: params.tenantId },
    });
    if (!session) {
      throw new AppError("Sesión de caja no encontrada.", 404, "NOT_FOUND");
    }
    if (session.status === "CLOSED") {
      throw new ValidationError("Esta sesión de caja ya se encuentra cerrada.");
    }

    const summary = await computeCashRegisterSummary(
      params.tenantId,
      session.id,
      tx
    );
    const expectedCashCents = numberCentsToBigInt(summary.expectedCashCents);
    const countedCashCents = numberCentsToBigInt(data.countedCashCents);
    const cashDifferenceCents = countedCashCents - expectedCashCents;

    const closed = await tx.cashRegisterSession.update({
      where: { id: session.id },
      data: {
        status: "CLOSED",
        closedByUserId: params.actorUserId,
        closedAt: new Date(),
        expectedCashCents,
        countedCashCents,
        cashDifferenceCents,
        closingSummary: summary as unknown as Prisma.InputJsonValue,
        closingNotes: data.closingNotes,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CASH_REGISTER_CLOSED",
        entity: "CashRegisterSession",
        entityId: closed.id,
        metadata: {
          expectedCashCents: summary.expectedCashCents,
          countedCashCents: data.countedCashCents,
          cashDifferenceCents: bigintCentsToSafeNumber(cashDifferenceCents),
          totalRealCollectedCents: summary.totalRealCollectedCents,
        },
      },
      tx
    );

    return { session: closed, summary };
  });
}

export async function getBillingRangeReport(params: {
  tenantId: string;
  actorRole: Role;
  rangeStartUtc: Date;
  rangeEndUtc: Date;
}) {
  assertBillingOwnerOnly(params.actorRole);

  const [payments, expenses] = await Promise.all([
    prisma.payment.findMany({
      where: {
        tenantId: params.tenantId,
        voidedAt: null,
        paidAt: { gte: params.rangeStartUtc, lt: params.rangeEndUtc },
      },
      include: {
        sale: {
          select: {
            items: { select: { itemType: true, netTotalCents: true } },
          },
        },
      },
    }),
    prisma.expense.findMany({
      where: {
        tenantId: params.tenantId,
        voidedAt: null,
        spentAt: { gte: params.rangeStartUtc, lt: params.rangeEndUtc },
      },
      select: {
        category: true,
        paymentMethod: true,
        amountCents: true,
      },
    }),
  ]);

  return aggregatePaymentsAndExpenses({
    openingCashCents: 0n,
    payments,
    expenses,
  });
}

// ============================================================================
// SALES & COMBINED PAYMENTS (NO DUPLICAR SEÑAS EN CAJA)
// ============================================================================

export async function processPaymentLinesInTx(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  saleId: string;
  clientId: string | null;
  remainingBalanceCents: bigint;
  paymentLines: Array<{
    paymentMethod: PaymentMethodCode;
    appliedToDebtCents: number;
    adjustmentBps?: number;
    reference?: string | null;
    voucherCode?: string | null;
  }>;
  openCashSessionId: string | null;
  actorUserId: string;
  paidAt: Date;
}) {
  const { tx, tenantId, saleId, clientId, paymentLines, actorUserId, paidAt } =
    params;

  if (paymentLines.length === 0) {
    return {
      totalAppliedNewCents: 0n,
      totalCollectedNewCents: 0n,
    };
  }

  const configs = await getOrCreatePaymentMethodConfigs(tenantId, tx);
  const configByCode = new Map(configs.map((c) => [c.code, c]));

  let totalAppliedNewCents = 0n;
  let totalCollectedNewCents = 0n;

  for (const line of paymentLines) {
    const applied = numberCentsToBigInt(line.appliedToDebtCents);
    totalAppliedNewCents += applied;
  }

  if (totalAppliedNewCents > params.remainingBalanceCents) {
    throw new ValidationError(
      "La suma de los pagos supera el saldo pendiente de la venta."
    );
  }

  for (const line of paymentLines) {
    const config = configByCode.get(line.paymentMethod);
    if (!config || !config.isActive) {
      throw new ValidationError(
        `El medio de pago ${line.paymentMethod} no está activo.`
      );
    }

    const requestedBps =
      line.adjustmentBps !== undefined
        ? line.adjustmentBps
        : config.defaultAdjustmentBps;

    if (
      line.adjustmentBps !== undefined &&
      line.adjustmentBps !== config.defaultAdjustmentBps &&
      !config.allowManualAdjustmentOverride
    ) {
      throw new ValidationError(
        `El medio de pago ${config.label} no permite modificar su porcentaje de ajuste.`
      );
    }

    const appliedCents = numberCentsToBigInt(line.appliedToDebtCents);
    const computed = computePaymentAmounts({
      paymentMethod: line.paymentMethod,
      appliedToDebtCents: appliedCents,
      adjustmentBps: requestedBps,
    });

    let resolvedReference = line.reference ?? null;

    if (line.paymentMethod === "CLIENT_CREDIT") {
      if (!clientId) {
        throw new ValidationError(
          "Para pagar con Saldo a Favor debés asociar una clienta a la venta."
        );
      }
      const available = await getClientWalletBalance(tenantId, clientId, tx);
      if (appliedCents > available) {
        throw new ValidationError(
          "El monto a pagar con Saldo a Favor supera el saldo disponible de la clienta."
        );
      }

      const nextBalance = available - appliedCents;
      await tx.clientWalletTransaction.create({
        data: {
          tenantId,
          clientId,
          type: "PAYMENT_DEBIT",
          amountCents: -appliedCents,
          balanceAfterCents: nextBalance,
          referenceType: "SALE",
          referenceId: saleId,
          reason: `Aplicación de saldo a favor en venta ${saleId}`,
          createdByUserId: actorUserId,
        },
      });
    } else if (line.paymentMethod === "VOUCHER") {
      const codeCandidate = line.voucherCode ?? line.reference ?? "";
      const redeemed = await redeemGiftCardForSalePaymentInTx(
        {
          tenantId,
          code: codeCandidate,
          amountCents: appliedCents,
          saleId,
          redeemedByClientId: clientId,
          actorUserId,
          now: paidAt,
        },
        tx
      );
      if (redeemed) {
        resolvedReference = redeemed.code;
      }
    }

    await tx.payment.create({
      data: {
        tenantId,
        saleId,
        appointmentId: null,
        cashRegisterSessionId: params.openCashSessionId,
        kind: "SALE_PAYMENT",
        paymentMethod: line.paymentMethod,
        appliedToDebtCents: computed.appliedToDebtCents,
        adjustmentBps: computed.adjustmentBps,
        adjustmentCents: computed.adjustmentCents,
        collectedAmountCents: computed.collectedAmountCents,
        reference: resolvedReference,
        paidAt,
        recordedByUserId: actorUserId,
      },
    });

    totalCollectedNewCents += computed.collectedAmountCents;
  }

  return { totalAppliedNewCents, totalCollectedNewCents };
}

export async function createSaleWithPayments(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  paidAt?: Date;
}) {
  assertBillingAccess(params.actorRole);
  const data = createSaleSchema.parse(params.input);
  const paidAt = params.paidAt ?? new Date();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    let resolvedClientId = data.clientId;
    let appliedDepositCents = 0n;
    const saleItemCreates: Array<{
      itemType: SaleItemType;
      appointmentItemId: string | null;
      serviceId: string | null;
      professionalId: string | null;
      productId: string | null;
      description: string;
      quantity: number;
      unitListPriceCents: bigint;
      discountCents: bigint;
      netTotalCents: bigint;
    }> = [];

    // 1. Si cobra una visita de Agenda, pre-cargar sus AppointmentItem activos, coberturas de Pack y su seña
    if (data.appointmentId) {
      const existingSale = await tx.sale.findFirst({
        where: {
          tenantId: params.tenantId,
          appointmentId: data.appointmentId,
          status: { not: "VOIDED" },
        },
        select: { id: true },
      });
      if (existingSale) {
        throw new AppError(
          "Esta visita ya tiene un cobro registrado activo.",
          409,
          "APPOINTMENT_ALREADY_BILLED"
        );
      }

      const appt = await tx.appointment.findFirst({
        where: { id: data.appointmentId, tenantId: params.tenantId },
        include: {
          items: {
            where: { itemStatus: { not: "CANCELLED" } },
            orderBy: { sortOrder: "asc" },
            include: { service: { select: { name: true } } },
          },
        },
      });
      if (!appt) {
        throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
      }

      resolvedClientId = appt.clientId;

      const existingCoverages = await getActivePackCoverageForAppointmentItems(
        params.tenantId,
        appt.items.map((it) => it.id),
        tx
      );

      for (const item of appt.items) {
        let coverage = existingCoverages.get(item.id) ?? null;

        if (!coverage && data.packCoverages[item.id]) {
          coverage = await consumePackForAppointmentItemInTx(
            {
              tenantId: params.tenantId,
              clientId: appt.clientId,
              clientPackId: data.packCoverages[item.id]!,
              appointmentItemId: item.id,
              serviceId: item.serviceId,
              performedByProfessionalId: item.professionalId,
              actorUserId: params.actorUserId,
              now: paidAt,
            },
            tx
          );
        }

        if (coverage) {
          saleItemCreates.push({
            itemType: "SERVICE",
            appointmentItemId: item.id,
            serviceId: item.serviceId,
            professionalId: item.professionalId,
            productId: null,
            description: `${item.service.name} (Pack · Sesión ${coverage.sessionNumber} de ${coverage.totalSessions})`,
            quantity: 1,
            unitListPriceCents: 0n,
            discountCents: 0n,
            netTotalCents: 0n,
          });
        } else {
          saleItemCreates.push({
            itemType: "SERVICE",
            appointmentItemId: item.id,
            serviceId: item.serviceId,
            professionalId: item.professionalId,
            productId: null,
            description: item.service.name,
            quantity: 1,
            unitListPriceCents: item.listPriceCents,
            discountCents: 0n,
            netTotalCents: item.listPriceCents,
          });
        }
      }

      if (
        (appt.depositStatus === "PAID" ||
          appt.depositStatus === "TRANSFERRED") &&
        appt.paidDepositCents > 0n
      ) {
        appliedDepositCents = appt.paidDepositCents;
      }
    }

    // 2. Sumar ítems extra (productos, otros servicios o venta mostrador)
    for (const rawItem of data.items) {
      const unit = numberCentsToBigInt(rawItem.unitListPriceCents);
      const lineGross = unit * BigInt(rawItem.quantity);
      const disc = numberCentsToBigInt(rawItem.discountCents);
      if (disc > lineGross) {
        throw new ValidationError(
          `El descuento de "${rawItem.description}" no puede superar su subtotal.`
        );
      }
      saleItemCreates.push({
        itemType: rawItem.itemType,
        appointmentItemId: rawItem.appointmentItemId ?? null,
        serviceId: rawItem.serviceId ?? null,
        professionalId: rawItem.professionalId ?? null,
        productId: rawItem.productId ?? null,
        description: rawItem.description,
        quantity: rawItem.quantity,
        unitListPriceCents: unit,
        discountCents: disc,
        netTotalCents: lineGross - disc,
      });
    }

    if (saleItemCreates.length === 0) {
      throw new ValidationError(
        "La venta debe contener al menos un servicio o producto."
      );
    }

    if (resolvedClientId) {
      const client = await tx.client.findFirst({
        where: { id: resolvedClientId, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!client) {
        throw new ValidationError(
          "La clienta seleccionada no pertenece a esta estética."
        );
      }
    }

    const listSubtotalCents = saleItemCreates.reduce(
      (acc, i) => acc + i.unitListPriceCents * BigInt(i.quantity),
      0n
    );
    const itemsNetSum = saleItemCreates.reduce(
      (acc, i) => acc + i.netTotalCents,
      0n
    );
    const manualDiscountCents = numberCentsToBigInt(data.manualDiscountCents);
    if (manualDiscountCents > itemsNetSum) {
      throw new ValidationError(
        "El descuento manual no puede superar el subtotal neto."
      );
    }

    const netSubtotalCents = itemsNetSum - manualDiscountCents;
    if (appliedDepositCents > netSubtotalCents) {
      appliedDepositCents = netSubtotalCents;
    }

    const initialRemainingBalance = netSubtotalCents - appliedDepositCents;

    const openSession = await tx.cashRegisterSession.findFirst({
      where: { tenantId: params.tenantId, status: "OPEN" },
      select: { id: true },
    });

    const sale = await tx.sale.create({
      data: {
        tenantId: params.tenantId,
        clientId: resolvedClientId,
        appointmentId: data.appointmentId,
        status: "OPEN",
        listSubtotalCents,
        manualDiscountCents,
        netSubtotalCents,
        appliedDepositCents,
        totalPaidAppliedCents: 0n,
        totalCollectedCents: 0n,
        balanceDueCents: initialRemainingBalance,
        notes: data.notes,
        createdByUserId: params.actorUserId,
        items: {
          create: saleItemCreates.map((it) => ({
            tenantId: params.tenantId,
            ...it,
          })),
        },
      },
    });

    // Descuento 1-a-1 de stock RESALE vía contrato desacoplado INVENTORY
    const resaleProductLines = saleItemCreates
      .filter((it) => it.itemType === "PRODUCT" && Boolean(it.productId))
      .map((it) => ({
        productId: it.productId!,
        quantity: it.quantity,
        description: it.description,
      }));
    if (resaleProductLines.length > 0) {
      await deductInventoryForSaleInTx(
        {
          tenantId: params.tenantId,
          saleId: sale.id,
          lines: resaleProductLines,
          actorUserId: params.actorUserId,
        },
        tx
      );
    }

    const { totalAppliedNewCents, totalCollectedNewCents } =
      await processPaymentLinesInTx({
        tx,
        tenantId: params.tenantId,
        saleId: sale.id,
        clientId: resolvedClientId,
        remainingBalanceCents: initialRemainingBalance,
        paymentLines: data.payments,
        openCashSessionId: openSession?.id ?? null,
        actorUserId: params.actorUserId,
        paidAt,
      });

    const finalBalanceDue = initialRemainingBalance - totalAppliedNewCents;
    const finalStatus =
      finalBalanceDue === 0n
        ? "PAID"
        : totalAppliedNewCents > 0n || appliedDepositCents > 0n
          ? "PARTIALLY_PAID"
          : "OPEN";

    const updatedSale = await tx.sale.update({
      where: { id: sale.id },
      data: {
        totalPaidAppliedCents: totalAppliedNewCents,
        totalCollectedCents: totalCollectedNewCents,
        balanceDueCents: finalBalanceDue,
        status: finalStatus,
      },
      include: {
        items: true,
        payments: true,
      },
    });

    // Actualizar visita: aplicar seña sin volver a ingresar dinero hoy
    if (data.appointmentId) {
      const updateData: Prisma.AppointmentUpdateInput = {};
      if (appliedDepositCents > 0n) {
        updateData.depositStatus = "APPLIED";
      }
      if (data.markAppointmentCompleted && finalStatus === "PAID") {
        updateData.status = "COMPLETED";
        const itemsToComplete = await tx.appointmentItem.findMany({
          where: {
            tenantId: params.tenantId,
            appointmentId: data.appointmentId,
            itemStatus: { not: "CANCELLED" },
          },
          select: { id: true, serviceId: true },
        });
        await tx.appointmentItem.updateMany({
          where: {
            tenantId: params.tenantId,
            appointmentId: data.appointmentId,
            itemStatus: { not: "CANCELLED" },
          },
          data: { itemStatus: "COMPLETED" },
        });
        for (const it of itemsToComplete) {
          await notifyInventoryAppointmentItemCompletedInTx(
            {
              tenantId: params.tenantId,
              appointmentItemId: it.id,
              serviceId: it.serviceId,
              actorUserId: params.actorUserId,
            },
            tx
          );
        }
      }
      if (Object.keys(updateData).length > 0) {
        await tx.appointment.update({
          where: { id: data.appointmentId },
          data: updateData,
        });
      }
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SALE_CREATED",
        entity: "Sale",
        entityId: updatedSale.id,
        metadata: {
          appointmentId: data.appointmentId,
          netSubtotalCents: bigintCentsToSafeNumber(netSubtotalCents),
          appliedDepositCents: bigintCentsToSafeNumber(appliedDepositCents),
          totalPaidAppliedCents: bigintCentsToSafeNumber(totalAppliedNewCents),
          totalCollectedCents: bigintCentsToSafeNumber(totalCollectedNewCents),
          status: finalStatus,
        },
      },
      tx
    );

    return updatedSale;
  });
}

export async function addPaymentToSale(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  paidAt?: Date;
}) {
  assertBillingAccess(params.actorRole);
  const data = addPaymentToSaleSchema.parse(params.input);
  const paidAt = params.paidAt ?? new Date();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const sale = await tx.sale.findFirst({
      where: { id: data.saleId, tenantId: params.tenantId },
    });
    if (!sale) {
      throw new AppError("Venta no encontrada.", 404, "NOT_FOUND");
    }
    if (sale.status === "VOIDED" || sale.status === "PAID") {
      throw new ValidationError(
        "No se pueden agregar pagos a una venta pagada o anulada."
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
        paymentLines: data.payments,
        openCashSessionId: openSession?.id ?? null,
        actorUserId: params.actorUserId,
        paidAt,
      });

    const nextBalance = sale.balanceDueCents - totalAppliedNewCents;
    const nextStatus = nextBalance === 0n ? "PAID" : "PARTIALLY_PAID";

    const updated = await tx.sale.update({
      where: { id: sale.id },
      data: {
        totalPaidAppliedCents: sale.totalPaidAppliedCents + totalAppliedNewCents,
        totalCollectedCents: sale.totalCollectedCents + totalCollectedNewCents,
        balanceDueCents: nextBalance,
        status: nextStatus,
      },
      include: { items: true, payments: true },
    });

    await syncPackPaidCentsForSaleInTx(
      {
        tenantId: params.tenantId,
        saleId: sale.id,
        deltaAppliedCents: totalAppliedNewCents,
      },
      tx
    );

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SALE_PAYMENT_ADDED",
        entity: "Sale",
        entityId: updated.id,
        metadata: {
          appliedCents: bigintCentsToSafeNumber(totalAppliedNewCents),
          collectedCents: bigintCentsToSafeNumber(totalCollectedNewCents),
          status: nextStatus,
        },
      },
      tx
    );

    return updated;
  });
}

export async function voidSale(params: {
  tenantId: string;
  saleId: string;
  actorUserId: string;
  actorRole: Role;
  reason: string;
}) {
  assertBillingOwnerOnly(params.actorRole);
  const { reason } = voidReasonSchema.parse({ reason: params.reason });

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const sale = await tx.sale.findFirst({
      where: { id: params.saleId, tenantId: params.tenantId },
      include: { payments: { where: { voidedAt: null } } },
    });
    if (!sale) {
      throw new AppError("Venta no encontrada.", 404, "NOT_FOUND");
    }
    if (sale.status === "VOIDED") {
      throw new ValidationError("Esta venta ya se encuentra anulada.");
    }

    const now = new Date();
    await tx.payment.updateMany({
      where: { tenantId: params.tenantId, saleId: sale.id, voidedAt: null },
      data: { voidedAt: now },
    });

    // Reintegrar saldo a favor si se consumió CLIENT_CREDIT en esta venta
    const creditUsed = sale.payments
      .filter((p) => p.paymentMethod === "CLIENT_CREDIT")
      .reduce((acc, p) => acc + p.appliedToDebtCents, 0n);

    if (creditUsed > 0n && sale.clientId) {
      const currentBalance = await getClientWalletBalance(
        params.tenantId,
        sale.clientId,
        tx
      );
      await tx.clientWalletTransaction.create({
        data: {
          tenantId: params.tenantId,
          clientId: sale.clientId,
          type: "SALE_VOID_REFUND",
          amountCents: creditUsed,
          balanceAfterCents: currentBalance + creditUsed,
          referenceType: "SALE",
          referenceId: sale.id,
          reason: `Reintegro por anulación de venta: ${reason}`,
          createdByUserId: params.actorUserId,
        },
      });
    }

    // Revertir canjes de Gift Card / Voucher si existieran (contrato desacoplado PACKS)
    await reverseGiftCardRedemptionsForSaleInTx(
      {
        tenantId: params.tenantId,
        saleId: sale.id,
        actorUserId: params.actorUserId,
        reason,
      },
      tx
    );

    // Reintegrar stock RESALE vendido en esta venta (contrato desacoplado INVENTORY)
    await restoreInventoryForVoidedSaleInTx(
      {
        tenantId: params.tenantId,
        saleId: sale.id,
        actorUserId: params.actorUserId,
        reason,
      },
      tx
    );

    // Sincronizar paidCents de packs vinculados a esta venta anulada
    await syncPackPaidCentsForSaleInTx(
      {
        tenantId: params.tenantId,
        saleId: sale.id,
        deltaAppliedCents: 0n,
        isVoided: true,
      },
      tx
    );

    // Si había aplicado una seña, devolver el estado de la seña a PAID
    if (sale.appointmentId && sale.appliedDepositCents > 0n) {
      await tx.appointment.updateMany({
        where: {
          id: sale.appointmentId,
          tenantId: params.tenantId,
          depositStatus: "APPLIED",
        },
        data: { depositStatus: "PAID" },
      });
    }

    const updated = await tx.sale.update({
      where: { id: sale.id },
      data: {
        status: "VOIDED",
        voidedAt: now,
        voidedByUserId: params.actorUserId,
        voidReason: reason,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SALE_VOIDED",
        entity: "Sale",
        entityId: updated.id,
        metadata: { reason, refundedWalletCents: bigintCentsToSafeNumber(creditUsed) },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// EXPENSES (GASTOS CHICOS DIARIOS)
// ============================================================================

export async function createExpense(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  file?: { body: Buffer; contentType: string; sizeBytes: number } | null;
}) {
  assertBillingAccess(params.actorRole);
  const data = createExpenseSchema.parse(params.input);

  let receiptKey: string | null = null;
  if (params.file && params.file.sizeBytes > 0) {
    const validated = validateProofFile({
      contentType: params.file.contentType,
      sizeBytes: params.file.sizeBytes,
    });
    receiptKey = `tenants/${params.tenantId}/expenses/${randomUUID()}.${validated.extension}`;
    await getStorageProvider().upload({
      key: receiptKey,
      body: params.file.body,
      contentType: validated.mimeType,
    });
  }

  return prisma.$transaction(async (tx) => {
    const openSession = await tx.cashRegisterSession.findFirst({
      where: { tenantId: params.tenantId, status: "OPEN" },
      select: { id: true },
    });

    const expense = await tx.expense.create({
      data: {
        tenantId: params.tenantId,
        cashRegisterSessionId: openSession?.id ?? null,
        category: data.category,
        description: data.description,
        amountCents: numberCentsToBigInt(data.amountCents),
        paymentMethod: data.paymentMethod,
        spentAt: data.spentAt,
        receiptKey,
        createdByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "EXPENSE_CREATED",
        entity: "Expense",
        entityId: expense.id,
        metadata: {
          category: data.category,
          amountCents: data.amountCents,
          paymentMethod: data.paymentMethod,
        },
      },
      tx
    );

    return expense;
  });
}

export async function voidExpense(params: {
  tenantId: string;
  expenseId: string;
  actorUserId: string;
  actorRole: Role;
  reason: string;
}) {
  assertBillingOwnerOnly(params.actorRole);
  const { reason } = voidReasonSchema.parse({ reason: params.reason });

  return prisma.$transaction(async (tx) => {
    const existing = await tx.expense.findFirst({
      where: { id: params.expenseId, tenantId: params.tenantId },
    });
    if (!existing) {
      throw new AppError("Gasto no encontrado.", 404, "NOT_FOUND");
    }
    if (existing.voidedAt) {
      throw new ValidationError("Este gasto ya se encuentra anulado.");
    }

    const updated = await tx.expense.update({
      where: { id: existing.id },
      data: {
        voidedAt: new Date(),
        voidedByUserId: params.actorUserId,
        voidReason: reason,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "EXPENSE_VOIDED",
        entity: "Expense",
        entityId: updated.id,
        metadata: { reason },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// WORKSPACE OVERVIEW LOADER (FOR /t/[slug]/billing)
// ============================================================================

export async function getBillingWorkspaceData(params: {
  tenantId: string;
  tenantSlug: string;
  actorRole: Role;
}) {
  assertBillingAccess(params.actorRole);
  const isOwner = params.actorRole === "OWNER";

  const [
    paymentMethods,
    openSession,
    closedSessions,
    recentSales,
    recentExpenses,
    pendingAppointments,
    clients,
    services,
    professionals,
  ] = await Promise.all([
    getOrCreatePaymentMethodConfigs(params.tenantId),
    prisma.cashRegisterSession.findFirst({
      where: { tenantId: params.tenantId, status: "OPEN" },
      include: { openedByUser: { select: { name: true } } },
    }),
    isOwner
      ? prisma.cashRegisterSession.findMany({
          where: { tenantId: params.tenantId, status: "CLOSED" },
          include: {
            openedByUser: { select: { name: true } },
            closedByUser: { select: { name: true } },
          },
          orderBy: { closedAt: "desc" },
          take: 30,
        })
      : Promise.resolve([]),
    prisma.sale.findMany({
      where: { tenantId: params.tenantId },
      include: {
        client: { select: { id: true, firstName: true, lastName: true } },
        items: true,
        payments: { where: { voidedAt: null } },
        createdByUser: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.expense.findMany({
      where: { tenantId: params.tenantId },
      include: { createdByUser: { select: { name: true } } },
      orderBy: { spentAt: "desc" },
      take: 40,
    }),
    prisma.appointment.findMany({
      where: {
        tenantId: params.tenantId,
        status: {
          notIn: ["CANCELLED_IN_TIME", "CANCELLED_LATE", "NO_SHOW"],
        },
        sales: {
          none: { status: { not: "VOIDED" } },
        },
      },
      include: {
        client: { select: { id: true, firstName: true, lastName: true } },
        items: {
          where: { itemStatus: { not: "CANCELLED" } },
          orderBy: { sortOrder: "asc" },
          include: {
            service: { select: { id: true, name: true } },
            professional: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { startsAt: "asc" },
      take: 50,
    }),
    prisma.client.findMany({
      where: { tenantId: params.tenantId, isActive: true },
      select: { id: true, firstName: true, lastName: true, phone: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      take: 200,
    }),
    prisma.service.findMany({
      where: { tenantId: params.tenantId, isActive: true },
      select: { id: true, name: true, priceCents: true },
      orderBy: { name: "asc" },
    }),
    prisma.professional.findMany({
      where: { tenantId: params.tenantId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const openSummary = openSession
    ? await computeCashRegisterSummary(params.tenantId, openSession.id)
    : null;

  const clientIds = clients.map((c) => c.id);
  const allPendingItemIds = pendingAppointments.flatMap((a) =>
    a.items.map((it) => it.id)
  );
  const [walletMap, packCoverageMap] = await Promise.all([
    getClientWalletBalancesMap(params.tenantId, clientIds),
    getActivePackCoverageForAppointmentItems(
      params.tenantId,
      allPendingItemIds
    ),
  ]);

  const storage = getStorageProvider();
  const expenseDtos = await Promise.all(
    recentExpenses.map(async (e) => ({
      id: e.id,
      category: e.category,
      description: e.description,
      amountCents: bigintCentsToSafeNumber(e.amountCents),
      paymentMethod: e.paymentMethod,
      spentAtIso: e.spentAt.toISOString(),
      createdByName: e.createdByUser.name,
      voidedAtIso: e.voidedAt?.toISOString() ?? null,
      voidReason: e.voidReason,
      receiptUrl: e.receiptKey
        ? await storage.getSignedUrl(e.receiptKey, 900, {
            tenantSlug: params.tenantSlug,
          })
        : null,
    }))
  );

  return {
    paymentMethods: paymentMethods.map((m) => ({
      id: m.id,
      code: m.code,
      label: m.label,
      defaultAdjustmentBps: m.defaultAdjustmentBps,
      allowManualAdjustmentOverride: m.allowManualAdjustmentOverride,
      countsAsCashDrawer: m.countsAsCashDrawer,
      isActive: m.isActive,
    })),
    openSession: openSession
      ? {
          id: openSession.id,
          openedAtIso: openSession.openedAt.toISOString(),
          openedByName: openSession.openedByUser.name,
          openingCashCents: bigintCentsToSafeNumber(
            openSession.openingCashCents
          ),
          summary: openSummary!,
        }
      : null,
    closedSessions: closedSessions.map((s) => ({
      id: s.id,
      openedAtIso: s.openedAt.toISOString(),
      closedAtIso: s.closedAt?.toISOString() ?? null,
      openedByName: s.openedByUser.name,
      closedByName: s.closedByUser?.name ?? null,
      openingCashCents: bigintCentsToSafeNumber(s.openingCashCents),
      expectedCashCents:
        s.expectedCashCents !== null
          ? bigintCentsToSafeNumber(s.expectedCashCents)
          : null,
      countedCashCents:
        s.countedCashCents !== null
          ? bigintCentsToSafeNumber(s.countedCashCents)
          : null,
      cashDifferenceCents:
        s.cashDifferenceCents !== null
          ? bigintCentsToSafeNumber(s.cashDifferenceCents)
          : null,
      closingSummary:
        (s.closingSummary as unknown as CashRegisterSummaryDTO | null) ?? null,
      closingNotes: s.closingNotes,
    })),
    recentSales: recentSales.map((s) => ({
      id: s.id,
      status: s.status,
      appointmentId: s.appointmentId,
      clientId: s.clientId,
      clientName: s.client
        ? `${s.client.firstName} ${s.client.lastName}`
        : "Venta mostrador",
      netSubtotalCents: bigintCentsToSafeNumber(s.netSubtotalCents),
      appliedDepositCents: bigintCentsToSafeNumber(s.appliedDepositCents),
      totalPaidAppliedCents: bigintCentsToSafeNumber(s.totalPaidAppliedCents),
      totalCollectedCents: bigintCentsToSafeNumber(s.totalCollectedCents),
      balanceDueCents: bigintCentsToSafeNumber(s.balanceDueCents),
      createdByName: s.createdByUser.name,
      createdAtIso: s.createdAt.toISOString(),
      voidReason: s.voidReason,
      items: s.items.map((it) => ({
        id: it.id,
        itemType: it.itemType,
        description: it.description,
        quantity: it.quantity,
        netTotalCents: bigintCentsToSafeNumber(it.netTotalCents),
      })),
      payments: s.payments.map((p) => ({
        id: p.id,
        paymentMethod: p.paymentMethod,
        appliedToDebtCents: bigintCentsToSafeNumber(p.appliedToDebtCents),
        adjustmentBps: p.adjustmentBps,
        adjustmentCents: bigintCentsToSafeNumber(p.adjustmentCents),
        collectedAmountCents: bigintCentsToSafeNumber(p.collectedAmountCents),
        reference: p.reference,
      })),
    })),
    recentExpenses: expenseDtos,
    pendingAppointments: pendingAppointments.map((a) => ({
      id: a.id,
      clientId: a.clientId,
      clientName: `${a.client.firstName} ${a.client.lastName}`,
      startsAtIso: a.startsAt.toISOString(),
      status: a.status,
      depositStatus: a.depositStatus,
      paidDepositCents:
        a.depositStatus === "PAID" || a.depositStatus === "TRANSFERRED"
          ? bigintCentsToSafeNumber(a.paidDepositCents)
          : 0,
      items: a.items.map((it) => {
        const cov = packCoverageMap.get(it.id);
        return {
          id: it.id,
          serviceId: it.service.id,
          serviceName: it.service.name,
          professionalId: it.professional.id,
          professionalName: it.professional.name,
          listPriceCents: bigintCentsToSafeNumber(it.listPriceCents),
          packCoverage: cov
            ? {
                clientPackId: cov.clientPackId,
                packName: cov.packName,
                sessionNumber: cov.sessionNumber,
                totalSessions: cov.totalSessions,
              }
            : null,
        };
      }),
    })),
    clients: clients.map((c) => ({
      id: c.id,
      fullName: `${c.firstName} ${c.lastName}`,
      phone: c.phone,
      walletBalanceCents: walletMap.get(c.id) ?? 0,
    })),
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      priceCents: bigintCentsToSafeNumber(s.priceCents),
    })),
    professionals,
    realCashflowMethods: REAL_CASHFLOW_PAYMENT_METHODS,
  };
}
