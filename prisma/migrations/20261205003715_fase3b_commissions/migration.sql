-- CreateEnum
CREATE TYPE "CommissionRuleScope" AS ENUM ('SERVICE', 'SERVICE_WITH_EQUIPMENT', 'PRODUCT_SALE', 'PACK_SALE');

-- CreateEnum
CREATE TYPE "CommissionSettlementStatus" AS ENUM ('DRAFT', 'APPROVED', 'PAID', 'VOIDED');

-- CreateEnum
CREATE TYPE "CommissionSourceType" AS ENUM ('SINGLE_SERVICE', 'PACK_SESSION', 'PACK_SALE', 'PRODUCT_SALE');

-- CreateTable
CREATE TABLE "TenantCommissionPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "defaultServiceBps" INTEGER NOT NULL DEFAULT 3000,
    "defaultEquipmentServiceBps" INTEGER NOT NULL DEFAULT 2000,
    "defaultProductSaleBps" INTEGER NOT NULL DEFAULT 1000,
    "packSaleCommissionEnabled" BOOLEAN NOT NULL DEFAULT true,
    "defaultPackSaleBps" INTEGER NOT NULL DEFAULT 500,
    "deductCashDiscountFromBase" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantCommissionPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "professionalId" TEXT,
    "serviceId" TEXT,
    "scope" "CommissionRuleScope" NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "fixedAmountCents" BIGINT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommissionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionSettlement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "CommissionSettlementStatus" NOT NULL DEFAULT 'DRAFT',
    "grossBaseCents" BIGINT NOT NULL,
    "commissionSubtotalCents" BIGINT NOT NULL,
    "manualAdjustmentCents" BIGINT NOT NULL DEFAULT 0,
    "adjustmentNotes" TEXT,
    "totalPayableCents" BIGINT NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedByUserId" TEXT,
    "paidAt" TIMESTAMP(3),
    "paidByUserId" TEXT,
    "paymentMethod" "PaymentMethodCode",
    "expenseId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedByUserId" TEXT,
    "voidReason" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommissionSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionSettlementItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "sourceType" "CommissionSourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "clientName" TEXT,
    "usesEquipment" BOOLEAN NOT NULL DEFAULT false,
    "baseAmountCents" BIGINT NOT NULL,
    "appliedRateBps" INTEGER NOT NULL,
    "appliedFixedCents" BIGINT,
    "ruleSummary" TEXT NOT NULL,
    "commissionCents" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommissionSettlementItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantCommissionPolicy_tenantId_key" ON "TenantCommissionPolicy"("tenantId");

-- CreateIndex
CREATE INDEX "CommissionRule_tenantId_isActive_scope_professionalId_servi_idx" ON "CommissionRule"("tenantId", "isActive", "scope", "professionalId", "serviceId");

-- CreateIndex
CREATE INDEX "CommissionSettlement_tenantId_professionalId_periodStart_pe_idx" ON "CommissionSettlement"("tenantId", "professionalId", "periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "CommissionSettlement_tenantId_status_idx" ON "CommissionSettlement"("tenantId", "status");

-- CreateIndex
CREATE INDEX "CommissionSettlementItem_tenantId_settlementId_idx" ON "CommissionSettlementItem"("tenantId", "settlementId");

-- CreateIndex
CREATE INDEX "CommissionSettlementItem_tenantId_sourceType_sourceId_idx" ON "CommissionSettlementItem"("tenantId", "sourceType", "sourceId");

-- AddForeignKey
ALTER TABLE "TenantCommissionPolicy" ADD CONSTRAINT "TenantCommissionPolicy_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_paidByUserId_fkey" FOREIGN KEY ("paidByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_voidedByUserId_fkey" FOREIGN KEY ("voidedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlement" ADD CONSTRAINT "CommissionSettlement_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlementItem" ADD CONSTRAINT "CommissionSettlementItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionSettlementItem" ADD CONSTRAINT "CommissionSettlementItem_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "CommissionSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

