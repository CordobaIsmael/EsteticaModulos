import { describe, expect, it } from "vitest";
import { ManualPaymentGatewayStub } from "@/core/payments/gateway";
import {
  calculateAdjustmentCents,
  computePaymentAmounts,
} from "@/modules/billing/math";

describe("Billing exact BigInt bps arithmetic & gateway stub", () => {
  it("calcula descuentos negativos (-10% efectivo) y recargos positivos (+15% crédito) sin floats", () => {
    expect(calculateAdjustmentCents(2500000n, -1000)).toBe(-250000n);
    expect(calculateAdjustmentCents(1000000n, 1500)).toBe(150000n);
    expect(calculateAdjustmentCents(33333n, 1500)).toBe(5000n); // 4999.95 -> 5000
    expect(calculateAdjustmentCents(1000000n, 0)).toBe(0n);
  });

  it("CLIENT_CREDIT y VOUCHER siempre devuelven ajuste 0 y collectedAmountCents 0 (no-cashflow)", () => {
    const credit = computePaymentAmounts({
      paymentMethod: "CLIENT_CREDIT",
      appliedToDebtCents: 1000000n,
      adjustmentBps: 1500,
    });
    expect(credit).toEqual({
      appliedToDebtCents: 1000000n,
      adjustmentBps: 0,
      adjustmentCents: 0n,
      collectedAmountCents: 0n,
    });

    const cash = computePaymentAmounts({
      paymentMethod: "CASH",
      appliedToDebtCents: 2000000n,
      adjustmentBps: -1000,
    });
    expect(cash).toEqual({
      appliedToDebtCents: 2000000n,
      adjustmentBps: -1000,
      adjustmentCents: -200000n,
      collectedAmountCents: 1800000n,
    });
  });

  it("ManualPaymentGatewayStub responde contrato estable para futuro enchufe", async () => {
    const gw = new ManualPaymentGatewayStub();
    const link = await gw.createDepositPaymentLink({
      tenantId: "t_1",
      appointmentId: "a_1",
      title: "Seña Limpieza",
      amountCents: 1000000n,
      currency: "ARS",
    });
    expect(link.provider).toBe("manual_stub");
    expect(link.paymentUrl).toBeNull();
    await expect(gw.parseWebhook()).rejects.toThrow();
  });
});
