-- CreateEnum
CREATE TYPE "InventoryItemKind" AS ENUM ('RESALE', 'CABIN_BULK', 'CABIN_UNIT');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('PURCHASE_IN', 'SALE_OUT', 'SALE_VOID_IN', 'CABIN_OPEN_OUT', 'SESSION_CONSUMABLE_OUT', 'MANUAL_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "RetentionCampaignType" AS ENUM ('INACTIVE', 'TOUCHUP', 'BIRTHDAY');

-- CreateEnum
CREATE TYPE "RetentionChannel" AS ENUM ('WHATSAPP_LINK');

-- CreateTable
CREATE TABLE "InventoryItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "brand" TEXT,
    "category" TEXT,
    "kind" "InventoryItemKind" NOT NULL,
    "unitLabel" TEXT NOT NULL DEFAULT 'Unidad',
    "currentStock" INTEGER NOT NULL DEFAULT 0,
    "minStock" INTEGER NOT NULL DEFAULT 0,
    "costCents" BIGINT,
    "salePriceCents" BIGINT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceConsumable" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "quantityPerSession" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceConsumable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "quantityDelta" INTEGER NOT NULL,
    "stockAfter" INTEGER NOT NULL,
    "unitCostCents" BIGINT,
    "referenceType" TEXT,
    "referenceId" TEXT,
    "notes" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TenantRetentionPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "inactiveWarningDays" INTEGER NOT NULL DEFAULT 30,
    "inactiveCriticalDays" INTEGER NOT NULL DEFAULT 60,
    "touchupLeadDays" INTEGER NOT NULL DEFAULT 5,
    "birthdayLookaheadDays" INTEGER NOT NULL DEFAULT 7,
    "whatsappInactiveTemplate" TEXT NOT NULL DEFAULT '¡Hola {{clienta}}! Hace {{dias_sin_venir}} días que no te vemos por {{estetica}} desde tu último turno de {{ultimo_servicio}}. ¿Te gustaría reservar un espacio esta semana?',
    "whatsappTouchupTemplate" TEXT NOT NULL DEFAULT '¡Hola {{clienta}}! Ya pasaron {{dias_desde_sesion}} días desde tu última sesión de {{servicio}} (recomendamos repetir cada {{dias_recomendados}} días). ¿Coordinamos tu retoque en {{estetica}}?',
    "whatsappBirthdayTemplate" TEXT NOT NULL DEFAULT '¡Muy feliz cumpleaños {{clienta}}! 🎉 Desde {{estetica}} te deseamos un día hermoso y queremos regalarte un mimo especial en tu próxima visita.',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantRetentionPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetentionContactLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "campaignType" "RetentionCampaignType" NOT NULL,
    "serviceId" TEXT,
    "channel" "RetentionChannel" NOT NULL DEFAULT 'WHATSAPP_LINK',
    "messagePreview" TEXT NOT NULL,
    "contactedByUserId" TEXT NOT NULL,
    "contactedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetentionContactLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InventoryItem_tenantId_kind_isActive_idx" ON "InventoryItem"("tenantId", "kind", "isActive");

-- CreateIndex
CREATE INDEX "InventoryItem_tenantId_currentStock_idx" ON "InventoryItem"("tenantId", "currentStock");

-- CreateIndex
CREATE INDEX "ServiceConsumable_tenantId_serviceId_idx" ON "ServiceConsumable"("tenantId", "serviceId");

-- CreateIndex
CREATE INDEX "ServiceConsumable_tenantId_inventoryItemId_idx" ON "ServiceConsumable"("tenantId", "inventoryItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceConsumable_tenantId_serviceId_inventoryItemId_key" ON "ServiceConsumable"("tenantId", "serviceId", "inventoryItemId");

-- CreateIndex
CREATE INDEX "StockMovement_tenantId_inventoryItemId_createdAt_idx" ON "StockMovement"("tenantId", "inventoryItemId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_tenantId_referenceType_referenceId_idx" ON "StockMovement"("tenantId", "referenceType", "referenceId");

-- CreateIndex
CREATE UNIQUE INDEX "TenantRetentionPolicy_tenantId_key" ON "TenantRetentionPolicy"("tenantId");

-- CreateIndex
CREATE INDEX "RetentionContactLog_tenantId_clientId_campaignType_contacte_idx" ON "RetentionContactLog"("tenantId", "clientId", "campaignType", "contactedAt");

-- CreateIndex
CREATE INDEX "RetentionContactLog_tenantId_contactedAt_idx" ON "RetentionContactLog"("tenantId", "contactedAt");

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceConsumable" ADD CONSTRAINT "ServiceConsumable_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceConsumable" ADD CONSTRAINT "ServiceConsumable_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceConsumable" ADD CONSTRAINT "ServiceConsumable_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantRetentionPolicy" ADD CONSTRAINT "TenantRetentionPolicy_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionContactLog" ADD CONSTRAINT "RetentionContactLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionContactLog" ADD CONSTRAINT "RetentionContactLog_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionContactLog" ADD CONSTRAINT "RetentionContactLog_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionContactLog" ADD CONSTRAINT "RetentionContactLog_contactedByUserId_fkey" FOREIGN KEY ("contactedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

