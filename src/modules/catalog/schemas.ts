import { z } from "zod";
import { hhmmToMinutes } from "@/shared/lib/date";

const hhmmSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Formato de hora inválido (usar HH:mm).");

const dateKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Formato de fecha inválido (usar YYYY-MM-DD).");

export const professionalSchema = z.object({
  id: z.string().optional(),
  userId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  name: z
    .string()
    .trim()
    .min(2, "El nombre debe tener al menos 2 caracteres.")
    .max(100),
  phone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  colorHex: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color inválido (usar formato #RRGGBB).")
    .default("#1F5F5B"),
  type: z.enum(["STAFF", "EXTERNAL"]).default("STAFF"),
  isActive: z.boolean().default(true),
});

export const scheduleSlotSchema = z
  .object({
    dayOfWeek: z.coerce.number().int().min(0).max(6),
    startTime: hhmmSchema,
    endTime: hhmmSchema,
  })
  .refine(
    (s) => hhmmToMinutes(s.endTime) > hhmmToMinutes(s.startTime),
    "La hora de fin debe ser posterior a la hora de inicio."
  );

export const replaceProfessionalSchedulesSchema = z.object({
  professionalId: z.string().min(1),
  slots: z.array(scheduleSlotSchema),
});

export const professionalDateOverrideSchema = z
  .object({
    professionalId: z.string().min(1),
    date: dateKeySchema,
    isAvailable: z.boolean(),
    startTime: hhmmSchema.optional().nullable(),
    endTime: hhmmSchema.optional().nullable(),
    reason: z
      .string()
      .trim()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((val, ctx) => {
    if (val.isAvailable) {
      if (!val.startTime || !val.endTime) {
        ctx.addIssue({
          code: "custom",
          message:
            "Una jornada habilitada debe indicar hora de inicio y fin.",
        });
        return;
      }
      if (hhmmToMinutes(val.endTime) <= hhmmToMinutes(val.startTime)) {
        ctx.addIssue({
          code: "custom",
          message: "La hora de fin debe ser posterior a la hora de inicio.",
        });
      }
    } else if ((val.startTime && !val.endTime) || (!val.startTime && val.endTime)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Para bloquear una franja parcial indicá inicio y fin, o dejá ambos vacíos para bloquear todo el día.",
      });
    } else if (
      val.startTime &&
      val.endTime &&
      hhmmToMinutes(val.endTime) <= hhmmToMinutes(val.startTime)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "La hora de fin debe ser posterior a la hora de inicio.",
      });
    }
  });

export const roomSchema = z.object({
  id: z.string().optional(),
  name: z
    .string()
    .trim()
    .min(2, "El nombre de la cabina debe tener al menos 2 caracteres.")
    .max(100),
  category: z
    .string()
    .trim()
    .min(2, "Ingresá una categoría.")
    .max(80),
  isActive: z.boolean().default(true),
});

export const equipmentSchema = z.object({
  id: z.string().optional(),
  name: z
    .string()
    .trim()
    .min(2, "El nombre del equipo debe tener al menos 2 caracteres.")
    .max(100),
  ownershipType: z.enum(["OWNED", "RENTED_EVENT"]).default("OWNED"),
  isActive: z.boolean().default(true),
});

export const equipmentDateOverrideSchema = z
  .object({
    equipmentId: z.string().min(1),
    date: dateKeySchema,
    isAvailable: z.boolean(),
    startTime: hhmmSchema.optional().nullable(),
    endTime: hhmmSchema.optional().nullable(),
    reason: z
      .string()
      .trim()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((val, ctx) => {
    if (val.isAvailable) {
      if (!val.startTime || !val.endTime) {
        ctx.addIssue({
          code: "custom",
          message:
            "Para habilitar un equipo por jornada debés indicar inicio y fin.",
        });
        return;
      }
      if (hhmmToMinutes(val.endTime) <= hhmmToMinutes(val.startTime)) {
        ctx.addIssue({
          code: "custom",
          message: "La hora de fin debe ser posterior a la hora de inicio.",
        });
      }
    } else if ((val.startTime && !val.endTime) || (!val.startTime && val.endTime)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Para mantenimiento parcial indicá inicio y fin, o dejá ambos vacíos para todo el día.",
      });
    } else if (
      val.startTime &&
      val.endTime &&
      hhmmToMinutes(val.endTime) <= hhmmToMinutes(val.startTime)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "La hora de fin debe ser posterior a la hora de inicio.",
      });
    }
  });

export const serviceSchema = z
  .object({
    id: z.string().optional(),
    name: z
      .string()
      .trim()
      .min(2, "El nombre del servicio debe tener al menos 2 caracteres.")
      .max(120),
    category: z.string().trim().min(2, "Ingresá una categoría.").max(80),
    durationMin: z.coerce
      .number()
      .int()
      .min(5, "La duración mínima es 5 minutos.")
      .max(480, "La duración máxima es 480 minutos."),
    bufferAfterMin: z.coerce.number().int().min(0).max(180).default(0),
    priceCents: z.coerce.number().int().min(0),
    depositType: z.enum(["NONE", "FIXED", "PERCENTAGE"]).default("NONE"),
    depositFixedCents: z.coerce.number().int().min(0).optional().nullable(),
    depositPercent: z.coerce.number().int().min(0).max(100).optional().nullable(),
    recommendedReturnDays: z.coerce
      .number()
      .int()
      .min(1)
      .max(365)
      .optional()
      .nullable(),
    requiresConsent: z.boolean().default(false),
    isActive: z.boolean().default(true),
    professionalIds: z.array(z.string().min(1)).default([]),
    roomIds: z.array(z.string().min(1)).default([]),
    equipmentIds: z.array(z.string().min(1)).default([]),
  })
  .superRefine((val, ctx) => {
    if (
      val.depositType === "FIXED" &&
      (val.depositFixedCents === null ||
        val.depositFixedCents === undefined ||
        val.depositFixedCents <= 0)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Ingresá un monto de seña fija mayor a 0.",
      });
    }
    if (
      val.depositType === "PERCENTAGE" &&
      (val.depositPercent === null ||
        val.depositPercent === undefined ||
        val.depositPercent <= 0 ||
        val.depositPercent > 100)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "El porcentaje de seña debe estar entre 1 y 100.",
      });
    }
  });
