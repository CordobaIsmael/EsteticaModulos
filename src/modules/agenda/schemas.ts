import { z } from "zod";

const isoDateTimeSchema = z
  .string()
  .datetime({ offset: true, message: "Fecha/hora ISO inválida." })
  .or(z.date())
  .transform((v) => (v instanceof Date ? v : new Date(v)));

const dateKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Formato de fecha inválido (YYYY-MM-DD).");

export const agendaPolicySchema = z.object({
  depositHoldHours: z.coerce.number().int().min(1).max(336),
  cancelWindowHours: z.coerce.number().int().min(0).max(168),
  maxReschedulesWithDeposit: z.coerce.number().int().min(0).max(10),
  rescheduleValidityDays: z.coerce.number().int().min(1).max(365),
  hideClientContactForProfessionals: z.boolean(),
  whatsappReminderTemplate: z
    .string()
    .trim()
    .min(10, "La plantilla de WhatsApp es demasiado corta.")
    .max(1500),
});

export const appointmentItemInputSchema = z.object({
  serviceId: z.string().min(1, "Seleccioná un servicio."),
  professionalId: z.string().min(1, "Seleccioná una profesional."),
  roomId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  startAt: isoDateTimeSchema,
  /** Si se omite, se calcula automáticamente como startAt + service.durationMin */
  endAt: isoDateTimeSchema.optional(),
  /** Equipos opcionales adicionales (los requeridos por ServiceEquipment siempre se incluyen) */
  equipmentIds: z.array(z.string().min(1)).optional(),
});

export const createAppointmentSchema = z.object({
  clientId: z.string().min(1, "Seleccioná una clienta."),
  items: z
    .array(appointmentItemInputSchema)
    .min(1, "La visita debe incluir al menos un servicio.")
    .max(10, "Máximo 10 servicios encadenados por visita."),
  /** Si se omite, se suma automáticamente la seña sugerida de cada servicio */
  expectedDepositCents: z.coerce.number().int().min(0).optional(),
  notes: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const rescheduleAppointmentSchema = z.object({
  appointmentId: z.string().min(1),
  items: z
    .array(appointmentItemInputSchema)
    .min(1, "La visita debe incluir al menos un servicio.")
    .max(10),
  notes: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const confirmDepositSchema = z.object({
  appointmentId: z.string().min(1),
  paidDepositCents: z.coerce
    .number()
    .int()
    .positive("El monto de la seña debe ser mayor a 0."),
  paymentMethod: z.enum([
    "CASH",
    "TRANSFER",
    "MERCADO_PAGO_QR",
    "DEBIT",
    "CREDIT",
  ]),
  reference: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  proofKey: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const cancelAppointmentSchema = z.object({
  appointmentId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .max(400)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const convertDepositToCreditSchema = z.object({
  appointmentId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá el motivo de la excepción para la auditoría.")
    .max(400),
});

export const updateItemStatusSchema = z.object({
  appointmentItemId: z.string().min(1),
  nextStatus: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
});

export const waitlistEntrySchema = z
  .object({
    clientId: z.string().min(1, "Seleccioná una clienta."),
    serviceId: z.string().min(1, "Seleccioná un servicio."),
    preferredProfessionalId: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
    preferredDateFrom: dateKeySchema,
    preferredDateTo: dateKeySchema,
    preferredTimeSlot: z
      .enum(["ANY", "MORNING", "AFTERNOON", "EVENING"])
      .default("ANY"),
    notes: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .refine(
    (d) => d.preferredDateTo >= d.preferredDateFrom,
    "La fecha 'hasta' debe ser igual o posterior a la fecha 'desde'."
  );
