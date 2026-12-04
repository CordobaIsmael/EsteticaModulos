import { z } from "zod";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));

const paymentMethodEnum = z.enum([
  "CASH",
  "TRANSFER",
  "MERCADO_PAGO_QR",
  "DEBIT",
  "CREDIT",
  "CLIENT_CREDIT",
  "VOUCHER",
]);

export const packPaymentLineSchema = z.object({
  paymentMethod: paymentMethodEnum,
  appliedToDebtCents: z.coerce
    .number()
    .int()
    .positive("El monto del pago debe ser mayor a 0."),
  adjustmentBps: z.coerce.number().int().min(-9000).max(20000).optional(),
  reference: optionalTrimmed(120),
});

export const packTemplateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, "Ingresá un nombre para la plantilla de pack.")
    .max(140),
  serviceId: z.string().min(1, "Seleccioná un servicio."),
  totalSessions: z.coerce
    .number()
    .int()
    .min(2, "Un pack debe tener al menos 2 sesiones.")
    .max(100),
  priceCents: z.coerce
    .number()
    .int()
    .positive("El precio del pack debe ser mayor a 0."),
  validityDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(1825)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? null : v)),
  isActive: z.boolean().optional().default(true),
});

export const updatePackTemplateSchema = packTemplateSchema.partial().extend({
  id: z.string().min(1),
});

export const sellClientPackSchema = z.object({
  clientId: z.string().min(1, "Seleccioná una clienta."),
  packTemplateId: optionalTrimmed(100),
  serviceId: optionalTrimmed(100),
  name: optionalTrimmed(140),
  totalSessions: z.coerce.number().int().min(1).max(100).optional(),
  agreedTotalCents: z.coerce
    .number()
    .int()
    .positive("El monto total acordado debe ser mayor a 0.")
    .optional(),
  validityDays: z.coerce.number().int().min(1).max(1825).optional().nullable(),
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .or(z.date())
    .optional()
    .nullable(),
  soldByProfessionalId: optionalTrimmed(100),
  notes: optionalTrimmed(1000),
  payments: z.array(packPaymentLineSchema).default([]),
  /** Usado solo cuando BILLING está desactivado o como pago inicial manual */
  manualPaidCents: z.coerce.number().int().min(0).optional(),
});

export const payClientPackBalanceSchema = z.object({
  clientPackId: z.string().min(1),
  payments: z.array(packPaymentLineSchema).default([]),
  manualPaidCents: z.coerce.number().int().positive().optional(),
});

export const consumePackSessionSchema = z.object({
  clientPackId: z.string().min(1),
  appointmentItemId: optionalTrimmed(100),
  performedByProfessionalId: optionalTrimmed(100),
  consumedAt: z
    .string()
    .datetime({ offset: true })
    .or(z.date())
    .optional()
    .transform((v) => (v ? (v instanceof Date ? v : new Date(v)) : new Date())),
});

export const reversePackConsumptionSchema = z.object({
  consumptionId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo válido para revertir la sesión (auditoría).")
    .max(400),
});

export const cancelClientPackSchema = z.object({
  clientPackId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo válido para cancelar el pack.")
    .max(400),
});

export const issueGiftCardSchema = z.object({
  type: z.enum(["MONETARY_AMOUNT", "SPECIFIC_SERVICE"]),
  initialAmountCents: z.coerce.number().int().positive().optional(),
  serviceId: optionalTrimmed(100),
  purchaserName: z
    .string()
    .trim()
    .min(2, "Ingresá el nombre de quien compra la Gift Card.")
    .max(120),
  purchaserClientId: optionalTrimmed(100),
  recipientName: z
    .string()
    .trim()
    .min(2, "Ingresá el nombre de la destinataria.")
    .max(120),
  recipientPhone: optionalTrimmed(40),
  recipientClientId: optionalTrimmed(100),
  message: optionalTrimmed(600),
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .or(z.date())
    .optional()
    .nullable(),
  customCode: optionalTrimmed(40),
  payments: z.array(packPaymentLineSchema).default([]),
});

export const voidGiftCardSchema = z.object({
  giftCardId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo para anular la Gift Card.")
    .max(400),
});
