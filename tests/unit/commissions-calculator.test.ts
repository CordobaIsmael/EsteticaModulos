import { describe, expect, it } from "vitest";
import {
  computeCommissionableBaseForSaleItem,
  computeCommissionCentsFromBps,
  formatBpsPercent,
  resolveCommissionForItem,
  type CommissionPolicyLike,
  type CommissionRuleLike,
} from "@/modules/commissions/calculator";

const DEFAULT_POLICY: CommissionPolicyLike = {
  defaultServiceBps: 3000,
  defaultEquipmentServiceBps: 2000,
  defaultProductSaleBps: 1000,
  packSaleCommissionEnabled: true,
  defaultPackSaleBps: 500,
  deductCashDiscountFromBase: false,
};

describe("COMMISSIONS — Motor puro de cálculo (BigInt + precedencia)", () => {
  it("calcula porcentajes en basis points con redondeo half-up exacto sin flotantes", () => {
    expect(computeCommissionCentsFromBps(2000000n, 2000)).toBe(400000n); // $20.000 * 20% = $4.000
    expect(computeCommissionCentsFromBps(12000000n, 500)).toBe(600000n); // $120.000 * 5% = $6.000
    expect(computeCommissionCentsFromBps(3333n, 1500)).toBe(500n); // 499.95 -> 500 centavos
    expect(computeCommissionCentsFromBps(100n, 3333)).toBe(33n);
    expect(computeCommissionCentsFromBps(0n, 3000)).toBe(0n);
    expect(formatBpsPercent(3000)).toBe("30%");
    expect(formatBpsPercent(1250)).toBe("12,5%");
    expect(formatBpsPercent(525)).toBe("5,25%");
  });

  it("respeta estrictamente los 5 niveles de precedencia y monto fijo por unidad", () => {
    const rules: CommissionRuleLike[] = [
      {
        id: "r_global_scope_eq",
        professionalId: null,
        serviceId: null,
        scope: "SERVICE_WITH_EQUIPMENT",
        rateBps: 1800,
        fixedAmountCents: null,
        isActive: true,
      },
      {
        id: "r_global_svc",
        professionalId: null,
        serviceId: "svc_laser",
        scope: "SERVICE_WITH_EQUIPMENT",
        rateBps: 1500,
        fixedAmountCents: null,
        isActive: true,
      },
      {
        id: "r_prof_scope_eq",
        professionalId: "prof_laura",
        serviceId: null,
        scope: "SERVICE_WITH_EQUIPMENT",
        rateBps: 2200,
        fixedAmountCents: null,
        isActive: true,
      },
      {
        id: "r_prof_svc",
        professionalId: "prof_laura",
        serviceId: "svc_laser",
        scope: "SERVICE_WITH_EQUIPMENT",
        rateBps: 2500,
        fixedAmountCents: null,
        isActive: true,
      },
      {
        id: "r_fixed_prod",
        professionalId: "prof_sofi",
        serviceId: null,
        scope: "PRODUCT_SALE",
        rateBps: 0,
        fixedAmountCents: 250000n, // $2.500 fijo por unidad
        isActive: true,
      },
    ];

    // Nivel 1: prof + service (25%)
    const lvl1 = resolveCommissionForItem(
      {
        sourceType: "SINGLE_SERVICE",
        professionalId: "prof_laura",
        serviceId: "svc_laser",
        usesEquipment: true,
        baseAmountCents: 2000000n,
      },
      rules,
      DEFAULT_POLICY
    );
    expect(lvl1.precedenceLevel).toBe(1);
    expect(lvl1.appliedRateBps).toBe(2500);
    expect(lvl1.commissionCents).toBe(500000n);

    // Nivel 2: prof + scope (22%) en otro servicio con equipo
    const lvl2 = resolveCommissionForItem(
      {
        sourceType: "SINGLE_SERVICE",
        professionalId: "prof_laura",
        serviceId: "svc_radio",
        usesEquipment: true,
        baseAmountCents: 2000000n,
      },
      rules,
      DEFAULT_POLICY
    );
    expect(lvl2.precedenceLevel).toBe(2);
    expect(lvl2.appliedRateBps).toBe(2200);
    expect(lvl2.commissionCents).toBe(440000n);

    // Nivel 3: global + service (15%) para otra profesional en svc_laser
    const lvl3 = resolveCommissionForItem(
      {
        sourceType: "SINGLE_SERVICE",
        professionalId: "prof_sofi",
        serviceId: "svc_laser",
        usesEquipment: true,
        baseAmountCents: 2000000n,
      },
      rules,
      DEFAULT_POLICY
    );
    expect(lvl3.precedenceLevel).toBe(3);
    expect(lvl3.appliedRateBps).toBe(1500);
    expect(lvl3.commissionCents).toBe(300000n);

    // Nivel 4: global + scope (18%) para otra profesional en otro servicio con equipo
    const lvl4 = resolveCommissionForItem(
      {
        sourceType: "SINGLE_SERVICE",
        professionalId: "prof_sofi",
        serviceId: "svc_radio",
        usesEquipment: true,
        baseAmountCents: 2000000n,
      },
      rules,
      DEFAULT_POLICY
    );
    expect(lvl4.precedenceLevel).toBe(4);
    expect(lvl4.appliedRateBps).toBe(1800);
    expect(lvl4.commissionCents).toBe(360000n);

    // Nivel 5: default servicio estándar (30%) sin reglas de scope SERVICE
    const lvl5 = resolveCommissionForItem(
      {
        sourceType: "SINGLE_SERVICE",
        professionalId: "prof_sofi",
        serviceId: "svc_cejas",
        usesEquipment: false,
        baseAmountCents: 1000000n,
      },
      rules,
      DEFAULT_POLICY
    );
    expect(lvl5.precedenceLevel).toBe(5);
    expect(lvl5.appliedRateBps).toBe(3000);
    expect(lvl5.commissionCents).toBe(300000n);

    // Monto fijo multiplicado por cantidad en venta de productos
    const fixedProd = resolveCommissionForItem(
      {
        sourceType: "PRODUCT_SALE",
        professionalId: "prof_sofi",
        serviceId: null,
        usesEquipment: false,
        baseAmountCents: 5600000n,
        quantity: 2,
      },
      rules,
      DEFAULT_POLICY
    );
    expect(fixedProd.appliedFixedCents).toBe(250000n);
    expect(fixedProd.commissionCents).toBe(500000n);
  });

  it("nunca suma recargos de tarjeta de crédito a la base y solo deduce descuento CASH si la política lo habilita", () => {
    const creditOnlyPayments = [
      { paymentMethod: "CREDIT" as const, adjustmentCents: 600000n }, // +15% recargo
    ];
    expect(
      computeCommissionableBaseForSaleItem({
        itemNetTotalCents: 4000000n,
        saleNetSubtotalCents: 4000000n,
        salePayments: creditOnlyPayments,
        deductCashDiscountFromBase: true,
      })
    ).toBe(4000000n);

    const cashDiscountPayments = [
      { paymentMethod: "CASH" as const, adjustmentCents: -400000n }, // -10% efectivo
    ];
    expect(
      computeCommissionableBaseForSaleItem({
        itemNetTotalCents: 4000000n,
        saleNetSubtotalCents: 4000000n,
        salePayments: cashDiscountPayments,
        deductCashDiscountFromBase: false,
      })
    ).toBe(4000000n);
    expect(
      computeCommissionableBaseForSaleItem({
        itemNetTotalCents: 4000000n,
        saleNetSubtotalCents: 4000000n,
        salePayments: cashDiscountPayments,
        deductCashDiscountFromBase: true,
      })
    ).toBe(3600000n);
  });
});
