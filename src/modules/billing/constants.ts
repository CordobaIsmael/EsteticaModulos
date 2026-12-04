import type { ExpenseCategory, PaymentMethodCode } from "@prisma/client";

export const REAL_CASHFLOW_PAYMENT_METHODS: readonly PaymentMethodCode[] = [
  "CASH",
  "TRANSFER",
  "MERCADO_PAGO_QR",
  "DEBIT",
  "CREDIT",
] as const;

export const NON_CASHFLOW_PAYMENT_METHODS: readonly PaymentMethodCode[] = [
  "CLIENT_CREDIT",
  "VOUCHER",
] as const;

export function isRealCashflowMethod(code: PaymentMethodCode): boolean {
  return (REAL_CASHFLOW_PAYMENT_METHODS as readonly string[]).includes(code);
}

export interface DefaultPaymentMethodSeed {
  code: PaymentMethodCode;
  label: string;
  defaultAdjustmentBps: number;
  allowManualAdjustmentOverride: boolean;
  countsAsCashDrawer: boolean;
  isActive: boolean;
}

export const DEFAULT_PAYMENT_METHOD_CONFIGS: readonly DefaultPaymentMethodSeed[] =
  [
    {
      code: "CASH",
      label: "Efectivo",
      defaultAdjustmentBps: -1000, // -10% descuento efectivo
      allowManualAdjustmentOverride: true,
      countsAsCashDrawer: true,
      isActive: true,
    },
    {
      code: "TRANSFER",
      label: "Transferencia / Alias",
      defaultAdjustmentBps: 0,
      allowManualAdjustmentOverride: true,
      countsAsCashDrawer: false,
      isActive: true,
    },
    {
      code: "MERCADO_PAGO_QR",
      label: "Mercado Pago / QR",
      defaultAdjustmentBps: 0,
      allowManualAdjustmentOverride: true,
      countsAsCashDrawer: false,
      isActive: true,
    },
    {
      code: "DEBIT",
      label: "Débito",
      defaultAdjustmentBps: 0,
      allowManualAdjustmentOverride: true,
      countsAsCashDrawer: false,
      isActive: true,
    },
    {
      code: "CREDIT",
      label: "Crédito",
      defaultAdjustmentBps: 1500, // +15% recargo crédito
      allowManualAdjustmentOverride: true,
      countsAsCashDrawer: false,
      isActive: true,
    },
    {
      code: "CLIENT_CREDIT",
      label: "Saldo a favor",
      defaultAdjustmentBps: 0,
      allowManualAdjustmentOverride: false,
      countsAsCashDrawer: false,
      isActive: true,
    },
    {
      code: "VOUCHER",
      label: "Voucher / Gift Card",
      defaultAdjustmentBps: 0,
      allowManualAdjustmentOverride: false,
      countsAsCashDrawer: false,
      isActive: true,
    },
  ];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethodCode, string> = {
  CASH: "Efectivo",
  TRANSFER: "Transferencia / Alias",
  MERCADO_PAGO_QR: "Mercado Pago / QR",
  DEBIT: "Débito",
  CREDIT: "Crédito",
  CLIENT_CREDIT: "Saldo a favor",
  VOUCHER: "Voucher / Gift Card",
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  SUPPLIES: "Insumos de cabina",
  COFFEE_SNACKS: "Café / Snacks",
  DISPOSABLES: "Descartables",
  EQUIPMENT_MAINTENANCE: "Mantenimiento equipos",
  UTILITIES: "Servicios / Gastos fijos",
  OTHER: "Otros gastos",
};
