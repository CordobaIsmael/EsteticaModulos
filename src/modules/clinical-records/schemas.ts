import { z } from "zod";
import { CRITICAL_CLINICAL_FLAGS } from "@/modules/clinical-records/constants";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));

export const clinicalPolicySchema = z.object({
  healthReviewMaxMonths: z.coerce.number().int().min(1).max(36),
  defaultConsentValidityMonths: z.coerce.number().int().min(1).max(60),
});

export const clinicalProfileSchema = z
  .object({
    skinType: optionalTrimmed(40),
    fitzpatrickType: optionalTrimmed(10),
    generalNotes: optionalTrimmed(2000),
    pregnancyOrLactation: z.boolean().default(false),
    pregnancyOrLactationDetail: optionalTrimmed(300),
    knownAllergies: z.boolean().default(false),
    knownAllergiesDetail: optionalTrimmed(300),
    riskMedication: z.boolean().default(false),
    riskMedicationDetail: optionalTrimmed(300),
    criticalMedicalHistory: z.boolean().default(false),
    criticalMedicalHistoryDetail: optionalTrimmed(300),
    activeSkinConditions: z.boolean().default(false),
    activeSkinConditionsDetail: optionalTrimmed(300),
    recentProceduresOrSun: z.boolean().default(false),
    recentProceduresOrSunDetail: optionalTrimmed(300),
  })
  .superRefine((data, ctx) => {
    for (const flag of CRITICAL_CLINICAL_FLAGS) {
      if (data[flag.key] && !data[flag.detailKey]) {
        ctx.addIssue({
          code: "custom",
          path: [flag.detailKey],
          message: `Ingresá el detalle breve para "${flag.label}".`,
        });
      }
    }
  });

export const machineParamsSchema = z
  .record(z.string().min(1).max(60), z.union([z.string().max(300), z.number(), z.boolean()]))
  .optional()
  .nullable();

export const sessionRecordSchema = z.object({
  clientId: z.string().min(1),
  appointmentItemId: optionalTrimmed(100),
  serviceId: optionalTrimmed(100),
  professionalId: optionalTrimmed(100),
  performedAt: z
    .string()
    .datetime({ offset: true })
    .or(z.date())
    .optional()
    .transform((v) => (v ? (v instanceof Date ? v : new Date(v)) : new Date())),
  productsUsed: optionalTrimmed(1500),
  machineParams: machineParamsSchema,
  evolutionNotes: optionalTrimmed(3000),
});

export const sessionPhotoMetaSchema = z.object({
  clientId: z.string().min(1),
  sessionRecordId: optionalTrimmed(100),
  kind: z.enum(["BEFORE", "AFTER", "PROGRESS"]).default("BEFORE"),
  zone: optionalTrimmed(120),
  caption: optionalTrimmed(300),
  takenAt: z
    .string()
    .datetime({ offset: true })
    .or(z.date())
    .optional()
    .transform((v) => (v ? (v instanceof Date ? v : new Date(v)) : new Date())),
});

export const clientConsentSchema = z.object({
  clientId: z.string().min(1),
  treatmentCategory: z.string().trim().min(2).max(80).default("GENERAL"),
  title: z
    .string()
    .trim()
    .min(3, "Ingresá el título del consentimiento.")
    .max(160),
  signedAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de firma inválida (YYYY-MM-DD).")
    .or(z.date()),
  expiresAt: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v),
      "Fecha de vencimiento inválida (YYYY-MM-DD)."
    )
    .or(z.date().nullable()),
  notes: optionalTrimmed(1000),
});

export const auditReasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo válido para el registro de auditoría.")
    .max(400),
});

export const consentTemplateSchema = z.object({
  treatmentCategory: z
    .string()
    .trim()
    .min(2, "Ingresá una categoría.")
    .max(80)
    .default("GENERAL"),
  title: z
    .string()
    .trim()
    .min(3, "Ingresá el título de la plantilla.")
    .max(160),
  bodyText: z
    .string()
    .trim()
    .min(20, "El texto del consentimiento debe tener al menos 20 caracteres.")
    .max(20000),
  validityMonths: z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? null : v)),
  isActive: z.boolean().optional().default(true),
});

export const updateConsentTemplateSchema = consentTemplateSchema
  .partial()
  .extend({
    id: z.string().min(1),
  });

export const createConsentRequestSchema = z.object({
  clientId: z.string().min(1),
  consentTemplateId: z.string().min(1, "Seleccioná una plantilla de consentimiento."),
  appointmentId: optionalTrimmed(100),
  expiresInHours: z.coerce.number().int().min(1).max(336).default(72),
});

export const submitPublicConsentSchema = z
  .object({
    pregnancyOrLactation: z.boolean().default(false),
    pregnancyOrLactationDetail: optionalTrimmed(300),
    knownAllergies: z.boolean().default(false),
    knownAllergiesDetail: optionalTrimmed(300),
    riskMedication: z.boolean().default(false),
    riskMedicationDetail: optionalTrimmed(300),
    criticalMedicalHistory: z.boolean().default(false),
    criticalMedicalHistoryDetail: optionalTrimmed(300),
    activeSkinConditions: z.boolean().default(false),
    activeSkinConditionsDetail: optionalTrimmed(300),
    recentProceduresOrSun: z.boolean().default(false),
    recentProceduresOrSunDetail: optionalTrimmed(300),
    accepted: z.literal(true, {
      error: "Debés aceptar el consentimiento informado para continuar.",
    }),
    signerFullName: z
      .string()
      .trim()
      .min(2, "Ingresá tu nombre y apellido.")
      .max(140),
    signerDocumentId: optionalTrimmed(40),
    signatureDataUrl: z
      .string()
      .min(40, "Dibujá tu firma en el recuadro antes de enviar."),
  })
  .superRefine((data, ctx) => {
    for (const flag of CRITICAL_CLINICAL_FLAGS) {
      if (data[flag.key] && !data[flag.detailKey]) {
        ctx.addIssue({
          code: "custom",
          path: [flag.detailKey],
          message: `Ingresá el detalle breve para "${flag.label}".`,
        });
      }
    }
  });
