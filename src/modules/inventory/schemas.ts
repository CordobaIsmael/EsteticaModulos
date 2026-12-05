import { z } from "zod";

const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));

export const inventoryKindEnum = z.enum(["RESALE", "CABIN_BULK", "CABIN_UNIT"]);

export const createInventoryItemSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Ingresá el nombre del producto o insumo.")
      .max(140),
    sku: optionalTrimmed(60),
    brand: optionalTrimmed(80),
    category: optionalTrimmed(80),
    kind: inventoryKindEnum,
    unitLabel: z.string().trim().min(1).max(40).default("Unidad"),
    currentStock: z.coerce.number().int().min(0).default(0),
    minStock: z.coerce.number().int().min(0).default(0),
    costCents: z.coerce.number().int().min(0).optional().nullable(),
    salePriceCents: z.coerce.number().int().min(0).optional().nullable(),
    isActive: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    if (
      data.kind === "RESALE" &&
      (data.salePriceCents === undefined ||
        data.salePriceCents === null ||
        data.salePriceCents <= 0)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["salePriceCents"],
        message:
          "Los productos de reventa (RESALE) deben tener un precio de venta mayor a 0.",
      });
    }
  });

export const updateInventoryItemSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().trim().min(2).max(140).optional(),
    sku: optionalTrimmed(60),
    brand: optionalTrimmed(80),
    category: optionalTrimmed(80),
    kind: inventoryKindEnum.optional(),
    unitLabel: z.string().trim().min(1).max(40).optional(),
    minStock: z.coerce.number().int().min(0).optional(),
    costCents: z.coerce.number().int().min(0).optional().nullable(),
    salePriceCents: z.coerce.number().int().min(0).optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.kind === "RESALE" &&
      data.salePriceCents !== undefined &&
      (data.salePriceCents === null || data.salePriceCents <= 0)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["salePriceCents"],
        message: "El precio de venta de un producto RESALE debe ser mayor a 0.",
      });
    }
  });

export const serviceConsumableSchema = z.object({
  serviceId: z.string().min(1, "Seleccioná un servicio."),
  inventoryItemId: z.string().min(1, "Seleccioná un consumible unitario."),
  quantityPerSession: z.coerce.number().int().min(1).max(50).default(1),
});

export const recordRestockSchema = z.object({
  inventoryItemId: z.string().min(1),
  quantity: z.coerce
    .number()
    .int()
    .positive("La cantidad de reposición debe ser mayor a 0."),
  unitCostCents: z.coerce.number().int().min(0).optional().nullable(),
  notes: optionalTrimmed(400),
});

export const openCabinBulkSchema = z.object({
  inventoryItemId: z.string().min(1),
  quantity: z.coerce
    .number()
    .int()
    .positive("La cantidad a pasar a cabina debe ser mayor a 0.")
    .default(1),
  notes: optionalTrimmed(400),
});

export const adjustStockSchema = z.object({
  inventoryItemId: z.string().min(1),
  quantityDelta: z.coerce
    .number()
    .int()
    .refine((v) => v !== 0, "El ajuste de stock no puede ser 0."),
  reason: z
    .string()
    .trim()
    .min(3, "Ingresá un motivo claro para el ajuste físico (auditoría).")
    .max(400),
});
