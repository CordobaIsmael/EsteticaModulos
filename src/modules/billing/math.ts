import type { PaymentMethodCode } from "@prisma/client";
import { isRealCashflowMethod } from "@/modules/billing/constants";

/**
 * Calcula el ajuste exacto en centavos a partir de basis points (100 bps = 1%, 10000 bps = 100%)
 * con redondeo entero simétrico (half-up) sin usar aritmética de punto flotante.
 * Ejemplos:
 * - appliedToDebtCents = 2500000n ($25.000), bps = -1000 (-10%) => adjustmentCents = -250000n (-$2.500)
 * - appliedToDebtCents = 1000000n ($10.000), bps = +1500 (+15%) => adjustmentCents = +150000n (+$1.500)
 */
export function calculateAdjustmentCents(
  appliedToDebtCents: bigint,
  adjustmentBps: number
): bigint {
  if (!Number.isInteger(adjustmentBps)) {
    throw new RangeError(
      `adjustmentBps debe ser un entero (basis points), se recibió: ${adjustmentBps}`
    );
  }
  if (appliedToDebtCents === 0n || adjustmentBps === 0) {
    return 0n;
  }

  const product = appliedToDebtCents * BigInt(adjustmentBps);
  const sign = product < 0n ? -1n : 1n;
  const absProduct = product < 0n ? -product : product;

  const rounded = (absProduct + 5000n) / 10000n;
  return sign * rounded;
}

export interface ComputedPaymentAmounts {
  appliedToDebtCents: bigint;
  adjustmentBps: number;
  adjustmentCents: bigint;
  collectedAmountCents: bigint;
}

/**
 * Calcula montos exactos de un pago:
 * - Para medios no-cashflow (`CLIENT_CREDIT`, `VOUCHER`): ajuste siempre 0 y
 *   `collectedAmountCents = 0n` para no inflar el ingreso real de dinero en caja/banco.
 * - Para medios reales (`CASH`, `TRANSFER`, `MERCADO_PAGO_QR`, `DEBIT`, `CREDIT`):
 *   `collectedAmountCents = appliedToDebtCents + adjustmentCents`.
 */
export function computePaymentAmounts(params: {
  paymentMethod: PaymentMethodCode;
  appliedToDebtCents: bigint;
  adjustmentBps: number;
}): ComputedPaymentAmounts {
  if (params.appliedToDebtCents <= 0n) {
    throw new RangeError("El monto aplicado a la deuda debe ser mayor a 0.");
  }

  if (!isRealCashflowMethod(params.paymentMethod)) {
    return {
      appliedToDebtCents: params.appliedToDebtCents,
      adjustmentBps: 0,
      adjustmentCents: 0n,
      collectedAmountCents: 0n,
    };
  }

  const adjustmentCents = calculateAdjustmentCents(
    params.appliedToDebtCents,
    params.adjustmentBps
  );
  const collectedAmountCents = params.appliedToDebtCents + adjustmentCents;

  if (collectedAmountCents < 0n) {
    throw new RangeError(
      "El descuento del medio de pago no puede superar el 100% del monto aplicado."
    );
  }

  return {
    appliedToDebtCents: params.appliedToDebtCents,
    adjustmentBps: params.adjustmentBps,
    adjustmentCents,
    collectedAmountCents,
  };
}
