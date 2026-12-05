import type {
  CommissionRuleScope,
  CommissionSourceType,
  PaymentMethodCode,
} from "@prisma/client";

export interface CommissionPolicyLike {
  defaultServiceBps: number;
  defaultEquipmentServiceBps: number;
  defaultProductSaleBps: number;
  packSaleCommissionEnabled: boolean;
  defaultPackSaleBps: number;
  deductCashDiscountFromBase: boolean;
}

export interface CommissionRuleLike {
  id: string;
  professionalId: string | null;
  serviceId: string | null;
  scope: CommissionRuleScope;
  rateBps: number;
  fixedAmountCents: bigint | null;
  isActive: boolean;
  updatedAt?: Date;
}

export interface CommissionResolutionInput {
  sourceType: CommissionSourceType;
  professionalId: string;
  serviceId: string | null;
  usesEquipment: boolean;
  baseAmountCents: bigint;
  quantity?: number;
}

export interface CommissionResolutionResult {
  appliedRateBps: number;
  appliedFixedCents: bigint | null;
  commissionCents: bigint;
  ruleSummary: string;
  matchedRuleId: string | null;
  precedenceLevel: 1 | 2 | 3 | 4 | 5;
}

export const COMMISSION_SCOPE_LABELS: Record<CommissionRuleScope, string> = {
  SERVICE: "Servicio estándar",
  SERVICE_WITH_EQUIPMENT: "Servicio con aparatología",
  PRODUCT_SALE: "Venta de producto",
  PACK_SALE: "Venta de pack",
};

export const COMMISSION_SOURCE_LABELS: Record<CommissionSourceType, string> = {
  SINGLE_SERVICE: "Sesión suelta",
  PACK_SESSION: "Sesión de pack",
  PACK_SALE: "Venta de pack",
  PRODUCT_SALE: "Venta de producto",
};

/**
 * Formatea basis points enteros (ej. 3000 => "30%", 1250 => "12,5%", 25 => "0,25%")
 * sin aritmética de punto flotante.
 */
export function formatBpsPercent(bps: number): string {
  if (!Number.isInteger(bps)) {
    throw new RangeError(`Se esperaba basis points entero, se recibió: ${bps}`);
  }
  const sign = bps < 0 ? "-" : "";
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  if (frac === 0) return `${sign}${whole}%`;
  const fracStr = String(frac).padStart(2, "0").replace(/0+$/, "");
  return `${sign}${whole},${fracStr}%`;
}

/**
 * Calcula comisión en centavos (BigInt) a partir de una base en centavos y tasa en basis points (0..10000).
 * Usa redondeo half-up exacto en enteros (cero punto flotante).
 */
export function computeCommissionCentsFromBps(
  baseCents: bigint,
  rateBps: number
): bigint {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) {
    throw new RangeError(
      `La tasa en basis points debe estar entre 0 y 10000, se recibió: ${rateBps}`
    );
  }
  if (baseCents <= 0n || rateBps === 0) return 0n;
  return (baseCents * BigInt(rateBps) + 5000n) / 10000n;
}

/**
 * Determina la base comisionable de un SaleItem de servicio.
 * - Si `deductCashDiscountFromBase` es `false`: devuelve `itemNetTotalCents` tal cual.
 * - Si `deductCashDiscountFromBase` es `true`: descuenta proporcionalmente solo los descuentos
 *   reales por pago en efectivo (`paymentMethod === "CASH"` con `adjustmentCents < 0n`).
 * - Los recargos financieros (ej. tarjeta de crédito `+15%`, `adjustmentCents > 0n`) NUNCA
 *   aumentan la base comisionable.
 */
export function computeCommissionableBaseForSaleItem(params: {
  itemNetTotalCents: bigint;
  saleNetSubtotalCents: bigint;
  salePayments: ReadonlyArray<{
    paymentMethod: PaymentMethodCode;
    adjustmentCents: bigint;
    voidedAt?: Date | null;
  }>;
  deductCashDiscountFromBase: boolean;
}): bigint {
  const {
    itemNetTotalCents,
    saleNetSubtotalCents,
    salePayments,
    deductCashDiscountFromBase,
  } = params;

  if (itemNetTotalCents <= 0n) return 0n;
  if (!deductCashDiscountFromBase) return itemNetTotalCents;
  if (saleNetSubtotalCents <= 0n) return itemNetTotalCents;

  let totalCashDiscountAbs = 0n;
  for (const payment of salePayments) {
    if (payment.voidedAt) continue;
    if (payment.paymentMethod === "CASH" && payment.adjustmentCents < 0n) {
      totalCashDiscountAbs += -payment.adjustmentCents;
    }
  }

  if (totalCashDiscountAbs <= 0n) return itemNetTotalCents;

  const proportionalDiscount =
    (totalCashDiscountAbs * itemNetTotalCents + saleNetSubtotalCents / 2n) /
    saleNetSubtotalCents;

  if (proportionalDiscount >= itemNetTotalCents) return 0n;
  return itemNetTotalCents - proportionalDiscount;
}

function resolveTargetScope(
  sourceType: CommissionSourceType,
  usesEquipment: boolean
): CommissionRuleScope {
  if (sourceType === "PRODUCT_SALE") return "PRODUCT_SALE";
  if (sourceType === "PACK_SALE") return "PACK_SALE";
  return usesEquipment ? "SERVICE_WITH_EQUIPMENT" : "SERVICE";
}

function isServiceBasedSource(sourceType: CommissionSourceType): boolean {
  return sourceType === "SINGLE_SERVICE" || sourceType === "PACK_SESSION";
}

function isServiceRuleScope(scope: CommissionRuleScope): boolean {
  return scope === "SERVICE" || scope === "SERVICE_WITH_EQUIPMENT";
}

function sortRulesDeterministically(
  rules: readonly CommissionRuleLike[]
): CommissionRuleLike[] {
  return [...rules].sort((a, b) => {
    const tA = a.updatedAt ? a.updatedAt.getTime() : 0;
    const tB = b.updatedAt ? b.updatedAt.getTime() : 0;
    if (tB !== tA) return tB - tA;
    return a.id.localeCompare(b.id);
  });
}

function formatRuleRateDetail(rule: CommissionRuleLike): string {
  if (rule.fixedAmountCents !== null) {
    const major = Number(rule.fixedAmountCents) / 100;
    return `fijo $${major.toLocaleString("es-AR", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })}`;
  }
  return formatBpsPercent(rule.rateBps);
}

function applyMatchedRule(
  rule: CommissionRuleLike,
  baseAmountCents: bigint,
  quantity: number,
  precedenceLevel: 1 | 2 | 3 | 4,
  summaryPrefix: string
): CommissionResolutionResult {
  const safeQty = Math.max(1, Math.trunc(quantity));
  if (rule.fixedAmountCents !== null) {
    const commissionCents = rule.fixedAmountCents * BigInt(safeQty);
    return {
      appliedRateBps: 0,
      appliedFixedCents: rule.fixedAmountCents,
      commissionCents: commissionCents > 0n ? commissionCents : 0n,
      ruleSummary: `${summaryPrefix} (${formatRuleRateDetail(rule)})`,
      matchedRuleId: rule.id,
      precedenceLevel,
    };
  }

  return {
    appliedRateBps: rule.rateBps,
    appliedFixedCents: null,
    commissionCents: computeCommissionCentsFromBps(baseAmountCents, rule.rateBps),
    ruleSummary: `${summaryPrefix} (${formatBpsPercent(rule.rateBps)})`,
    matchedRuleId: rule.id,
    precedenceLevel,
  };
}

/**
 * Motor determinístico de precedencia de reglas de comisión:
 * 1) Regla activa exacta (professionalId + serviceId) [para servicios / sesiones de pack]
 * 2) Regla activa (professionalId + scope)
 * 3) Regla activa (professionalId = null + serviceId) [para servicios / sesiones de pack]
 * 4) Regla activa (professionalId = null + scope)
 * 5) Default de TenantCommissionPolicy
 */
export function resolveCommissionForItem(
  input: CommissionResolutionInput,
  rules: readonly CommissionRuleLike[],
  policy: CommissionPolicyLike
): CommissionResolutionResult {
  const activeRules = sortRulesDeterministically(
    rules.filter((r) => r.isActive)
  );
  const targetScope = resolveTargetScope(input.sourceType, input.usesEquipment);
  const serviceBased = isServiceBasedSource(input.sourceType);
  const quantity = input.quantity ?? 1;

  // 1) Exacta (professionalId + serviceId)
  if (serviceBased && input.serviceId) {
    const exactWithScope = activeRules.find(
      (r) =>
        r.professionalId === input.professionalId &&
        r.serviceId === input.serviceId &&
        r.scope === targetScope
    );
    const exactAnyServiceScope =
      exactWithScope ??
      activeRules.find(
        (r) =>
          r.professionalId === input.professionalId &&
          r.serviceId === input.serviceId &&
          isServiceRuleScope(r.scope)
      );
    if (exactAnyServiceScope) {
      return applyMatchedRule(
        exactAnyServiceScope,
        input.baseAmountCents,
        quantity,
        1,
        "Regla profesional + servicio"
      );
    }
  }

  // 2) (professionalId + scope) sin serviceId específico
  const profScopeRule = activeRules.find(
    (r) =>
      r.professionalId === input.professionalId &&
      r.serviceId === null &&
      r.scope === targetScope
  );
  if (profScopeRule) {
    return applyMatchedRule(
      profScopeRule,
      input.baseAmountCents,
      quantity,
      2,
      `Regla profesional · ${COMMISSION_SCOPE_LABELS[targetScope]}`
    );
  }

  // 3) Global (professionalId = null + serviceId)
  if (serviceBased && input.serviceId) {
    const globalServiceExact = activeRules.find(
      (r) =>
        r.professionalId === null &&
        r.serviceId === input.serviceId &&
        r.scope === targetScope
    );
    const globalServiceAny =
      globalServiceExact ??
      activeRules.find(
        (r) =>
          r.professionalId === null &&
          r.serviceId === input.serviceId &&
          isServiceRuleScope(r.scope)
      );
    if (globalServiceAny) {
      return applyMatchedRule(
        globalServiceAny,
        input.baseAmountCents,
        quantity,
        3,
        "Regla global por servicio"
      );
    }
  }

  // 4) Global (professionalId = null + scope)
  const globalScopeRule = activeRules.find(
    (r) =>
      r.professionalId === null &&
      r.serviceId === null &&
      r.scope === targetScope
  );
  if (globalScopeRule) {
    return applyMatchedRule(
      globalScopeRule,
      input.baseAmountCents,
      quantity,
      4,
      `Regla global · ${COMMISSION_SCOPE_LABELS[targetScope]}`
    );
  }

  // 5) Default de TenantCommissionPolicy
  let defaultBps: number;
  let defaultLabel: string;
  switch (targetScope) {
    case "SERVICE_WITH_EQUIPMENT":
      defaultBps = policy.defaultEquipmentServiceBps;
      defaultLabel = "Default aparatología";
      break;
    case "PRODUCT_SALE":
      defaultBps = policy.defaultProductSaleBps;
      defaultLabel = "Default venta producto";
      break;
    case "PACK_SALE":
      defaultBps = policy.defaultPackSaleBps;
      defaultLabel = "Default venta de pack";
      break;
    case "SERVICE":
    default:
      defaultBps = policy.defaultServiceBps;
      defaultLabel = "Default servicio estándar";
      break;
  }

  return {
    appliedRateBps: defaultBps,
    appliedFixedCents: null,
    commissionCents: computeCommissionCentsFromBps(
      input.baseAmountCents,
      defaultBps
    ),
    ruleSummary: `${defaultLabel} (${formatBpsPercent(defaultBps)})`,
    matchedRuleId: null,
    precedenceLevel: 5,
  };
}
