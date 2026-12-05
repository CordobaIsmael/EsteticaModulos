import { z } from "zod";

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const bpsSchema = z
  .number()
  .int("La tasa debe ser un entero en basis points (ej. 3000 = 30%).")
  .min(0, "La tasa mínima es 0%.")
  .max(10000, "La tasa máxima es 100%.");

export const commissionRuleScopeSchema = z.enum([
  "SERVICE",
  "SERVICE_WITH_EQUIPMENT",
  "PRODUCT_SALE",
  "PACK_SALE",
]);

export const paymentMethodForSettlementSchema = z.enum([
  "CASH",
  "TRANSFER",
  "MERCADO_PAGO_QR",
  "DEBIT",
  "CREDIT",
]);

export const updateCommissionPolicySchema = z.object({
  defaultServiceBps: bpsSchema,
  defaultEquipmentServiceBps: bpsSchema,
  defaultProductSaleBps: bpsSchema,
  packSaleCommissionEnabled: z.boolean(),
  defaultPackSaleBps: bpsSchema,
  deductCashDiscountFromBase: z.boolean(),
});

export const createCommissionRuleSchema = z
  .object({
    professionalId: z.string().cuid().nullable().optional().default(null),
    serviceId: z.string().cuid().nullable().optional().default(null),
    scope: commissionRuleScopeSchema,
    rateBps: bpsSchema,
    fixedAmountCents: z
      .number()
      .int("El monto fijo debe estar en centavos enteros.")
      .min(0, "El monto fijo no puede ser negativo.")
      .nullable()
      .optional()
      .default(null),
    isActive: z.boolean().optional().default(true),
  })
  .refine(
    (data) => {
      if (
        (data.scope === "PRODUCT_SALE" || data.scope === "PACK_SALE") &&
        data.serviceId !== null
      ) {
        return false;
      }
      return true;
    },
    {
      message:
        "Las reglas de venta de producto o venta de pack no pueden restringirse a un servicio puntual.",
    }
  );

export const updateCommissionRuleSchema = z
  .object({
    id: z.string().cuid(),
    professionalId: z.string().cuid().nullable().optional(),
    serviceId: z.string().cuid().nullable().optional(),
    scope: commissionRuleScopeSchema.optional(),
    rateBps: bpsSchema.optional(),
    fixedAmountCents: z.number().int().min(0).nullable().optional(),
    isActive: z.boolean().optional(),
  });

export const previewCommissionsQuerySchema = z
  .object({
    fromDate: z.string().regex(DATE_KEY_REGEX, "Fecha desde inválida (YYYY-MM-DD)."),
    toDate: z.string().regex(DATE_KEY_REGEX, "Fecha hasta inválida (YYYY-MM-DD)."),
    professionalId: z.string().cuid().nullable().optional().default(null),
  })
  .refine((d) => d.fromDate <= d.toDate, {
    message: "La fecha 'Desde' no puede ser posterior a 'Hasta'.",
  });

export const createSettlementSchema = z
  .object({
    professionalId: z.string().cuid("Seleccioná una profesional válida."),
    fromDate: z.string().regex(DATE_KEY_REGEX, "Fecha desde inválida (YYYY-MM-DD)."),
    toDate: z.string().regex(DATE_KEY_REGEX, "Fecha hasta inválida (YYYY-MM-DD)."),
    initialStatus: z.enum(["DRAFT", "APPROVED"]).optional().default("DRAFT"),
    manualAdjustmentCents: z
      .number()
      .int("El ajuste manual debe expresarse en centavos enteros.")
      .optional()
      .default(0),
    adjustmentNotes: z
      .string()
      .trim()
      .max(300)
      .nullable()
      .optional()
      .default(null),
  })
  .refine((d) => d.fromDate <= d.toDate, {
    message: "La fecha 'Desde' no puede ser posterior a 'Hasta'.",
  });

export const markSettlementPaidSchema = z.object({
  settlementId: z.string().cuid(),
  paymentMethod: paymentMethodForSettlementSchema,
  recordAsExpense: z.boolean().optional().default(true),
});

export const voidSettlementSchema = z.object({
  settlementId: z.string().cuid(),
  reason: z
    .string()
    .trim()
    .min(3, "Indicá un motivo de anulación (mínimo 3 caracteres).")
    .max(300),
});
