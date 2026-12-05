import { z } from "zod";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));

export const updateRetentionPolicySchema = z
  .object({
    inactiveWarningDays: z.coerce.number().int().min(7).max(365),
    inactiveCriticalDays: z.coerce.number().int().min(14).max(730),
    touchupLeadDays: z.coerce.number().int().min(0).max(60),
    birthdayLookaheadDays: z.coerce.number().int().min(1).max(31),
    whatsappInactiveTemplate: z
      .string()
      .trim()
      .min(10, "La plantilla de inactivas debe tener al menos 10 caracteres.")
      .max(1500),
    whatsappTouchupTemplate: z
      .string()
      .trim()
      .min(10, "La plantilla de retoques debe tener al menos 10 caracteres.")
      .max(1500),
    whatsappBirthdayTemplate: z
      .string()
      .trim()
      .min(10, "La plantilla de cumpleaños debe tener al menos 10 caracteres.")
      .max(1500),
  })
  .superRefine((data, ctx) => {
    if (data.inactiveCriticalDays < data.inactiveWarningDays) {
      ctx.addIssue({
        code: "custom",
        path: ["inactiveCriticalDays"],
        message:
          "Los días críticos de inactividad deben ser mayores o iguales a los días de alerta.",
      });
    }
  });

export const logRetentionWhatsAppSchema = z.object({
  clientId: z.string().min(1),
  campaignType: z.enum(["INACTIVE", "TOUCHUP", "BIRTHDAY"]),
  serviceId: optionalTrimmed(100),
  daysSince: z.coerce.number().int().min(0).optional(),
  recommendedReturnDays: z.coerce.number().int().min(1).optional(),
  lastServiceName: optionalTrimmed(140),
});
