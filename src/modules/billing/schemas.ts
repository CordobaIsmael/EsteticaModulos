import { z } from "zod";

const paymentMethodEnum = z.enum([
  "CASH",
  "TRANSFER",
  "MERCADO_PAGO_QR",
  "DEBIT",
  "CREDIT",
  "CLIENT_CREDIT",
  "VOUCHER",
]);

const realCashflowMethodEnum = z.enum([
  "CASH",
  "TRANSFER",
  "MERCADO_PAGO_QR",
  "DEBIT",
  "CREDIT",
]);

export const updatePaymentMethodConfigSchema = z.object({
  code: paymentMethodEnum,
  label: z.string().trim().min(2).max(80),
  defaultAdjustmentBps: z.coerce.number().int().min(-9000).max(20000),
  allowManualAdjustmentOverride: z.boolean(),
  isActive: z.boolean(),
});

export const openCashRegisterSchema = z.object({
  openingCashCents: z.coerce.number().int().min(0),
});

export const closeCashRegisterSchema = z.object({
  sessionId: z.string().min(1),
  countedCashCents: z.coerce.number().int().min(0),
  closingNotes: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const saleItemInputSchema = z.object({
  itemType: z.enum(["SERVICE", "PRODUCT", "PACK", "VOUCHER", "OTHER"]),
  appointmentItemId: z.string().optional().nullable(),
  serviceId: z.string().optional().nullable(),
  professionalId: z.string().optional().nullable(),
  productId: z.string().optional().nullable(),
  description: z.string().trim().min(2, "Ingresá una descripción.").max(200),
  quantity: z.coerce.number().int().min(1).max(100).default(1),
  unitListPriceCents: z.coerce.number().int().min(0),
  discountCents: z.coerce.number().int().min(0).default(0),
});

export const paymentLineInputSchema = z.object({
  paymentMethod: paymentMethodEnum,
  appliedToDebtCents: z.coerce
    .number()
    .int()
    .positive("El monto del pago debe ser mayor a 0."),
  /** Si se omite, se usa defaultAdjustmentBps de PaymentMethodConfig */
  adjustmentBps: z.coerce.number().int().min(-9000).max(20000).optional(),
  reference: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  voucherCode: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const createSaleSchema = z.object({
  clientId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  appointmentId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  /** Si appointmentId está presente, se precargan automáticamente sus AppointmentItem activos; items adicionales se suman al mismo ticket */
  items: z.array(saleItemInputSchema).default([]),
  /** Mapa opcional appointmentItemId -> clientPackId para cubrir servicios de la visita con un pack activo de la clienta */
  packCoverages: z.record(z.string(), z.string()).optional().default({}),
  manualDiscountCents: z.coerce.number().int().min(0).default(0),
  payments: z.array(paymentLineInputSchema).default([]),
  markAppointmentCompleted: z.boolean().default(true),
  notes: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const addPaymentToSaleSchema = z.object({
  saleId: z.string().min(1),
  payments: z.array(paymentLineInputSchema).min(1),
});

export const voidReasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo válido para la anulación (auditoría).")
    .max(400),
});

export const createExpenseSchema = z.object({
  category: z.enum([
    "SUPPLIES",
    "COFFEE_SNACKS",
    "DISPOSABLES",
    "EQUIPMENT_MAINTENANCE",
    "UTILITIES",
    "OTHER",
  ]),
  description: z
    .string()
    .trim()
    .min(2, "Ingresá una descripción del gasto.")
    .max(200),
  amountCents: z.coerce
    .number()
    .int()
    .positive("El monto del gasto debe ser mayor a 0."),
  paymentMethod: realCashflowMethodEnum,
  spentAt: z
    .string()
    .datetime({ offset: true })
    .or(z.date())
    .optional()
    .transform((v) => (v ? (v instanceof Date ? v : new Date(v)) : new Date())),
});

export const manualWalletAdjustmentSchema = z.object({
  clientId: z.string().min(1),
  direction: z.enum(["CREDIT", "DEBIT"]),
  amountCents: z.coerce
    .number()
    .int()
    .positive("El monto debe ser mayor a 0."),
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo para el ajuste de saldo.")
    .max(300),
});
