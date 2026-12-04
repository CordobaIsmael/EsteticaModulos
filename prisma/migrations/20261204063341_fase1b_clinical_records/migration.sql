-- CreateEnum
CREATE TYPE "SessionPhotoKind" AS ENUM ('BEFORE', 'AFTER', 'PROGRESS');

-- CreateTable
CREATE TABLE "TenantClinicalPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "healthReviewMaxMonths" INTEGER NOT NULL DEFAULT 3,
    "defaultConsentValidityMonths" INTEGER NOT NULL DEFAULT 12,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantClinicalPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientClinicalProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "skinType" TEXT,
    "fitzpatrickType" TEXT,
    "generalNotes" TEXT,
    "pregnancyOrLactation" BOOLEAN NOT NULL DEFAULT false,
    "pregnancyOrLactationDetail" TEXT,
    "knownAllergies" BOOLEAN NOT NULL DEFAULT false,
    "knownAllergiesDetail" TEXT,
    "riskMedication" BOOLEAN NOT NULL DEFAULT false,
    "riskMedicationDetail" TEXT,
    "criticalMedicalHistory" BOOLEAN NOT NULL DEFAULT false,
    "criticalMedicalHistoryDetail" TEXT,
    "activeSkinConditions" BOOLEAN NOT NULL DEFAULT false,
    "activeSkinConditionsDetail" TEXT,
    "recentProceduresOrSun" BOOLEAN NOT NULL DEFAULT false,
    "recentProceduresOrSunDetail" TEXT,
    "lastHealthReviewAt" TIMESTAMP(3),
    "lastHealthReviewByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientClinicalProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionRecord" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "appointmentItemId" TEXT,
    "serviceId" TEXT,
    "professionalId" TEXT,
    "performedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT NOT NULL,
    "productsUsed" TEXT,
    "machineParams" JSONB,
    "evolutionNotes" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionPhoto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sessionRecordId" TEXT,
    "kind" "SessionPhotoKind" NOT NULL,
    "zone" TEXT,
    "caption" TEXT,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedByUserId" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientConsent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "treatmentCategory" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "storageKey" TEXT,
    "mimeType" TEXT,
    "notes" TEXT,
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "uploadedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientConsent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantClinicalPolicy_tenantId_key" ON "TenantClinicalPolicy"("tenantId");

-- CreateIndex
CREATE INDEX "ClientClinicalProfile_tenantId_lastHealthReviewAt_idx" ON "ClientClinicalProfile"("tenantId", "lastHealthReviewAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClientClinicalProfile_tenantId_clientId_key" ON "ClientClinicalProfile"("tenantId", "clientId");

-- CreateIndex
CREATE INDEX "SessionRecord_tenantId_clientId_performedAt_idx" ON "SessionRecord"("tenantId", "clientId", "performedAt");

-- CreateIndex
CREATE INDEX "SessionRecord_tenantId_appointmentItemId_idx" ON "SessionRecord"("tenantId", "appointmentItemId");

-- CreateIndex
CREATE INDEX "SessionRecord_tenantId_clientId_serviceId_performedAt_idx" ON "SessionRecord"("tenantId", "clientId", "serviceId", "performedAt");

-- CreateIndex
CREATE INDEX "SessionPhoto_tenantId_clientId_takenAt_idx" ON "SessionPhoto"("tenantId", "clientId", "takenAt");

-- CreateIndex
CREATE INDEX "ClientConsent_tenantId_clientId_treatmentCategory_idx" ON "ClientConsent"("tenantId", "clientId", "treatmentCategory");

-- AddForeignKey
ALTER TABLE "TenantClinicalPolicy" ADD CONSTRAINT "TenantClinicalPolicy_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientClinicalProfile" ADD CONSTRAINT "ClientClinicalProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientClinicalProfile" ADD CONSTRAINT "ClientClinicalProfile_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientClinicalProfile" ADD CONSTRAINT "ClientClinicalProfile_lastHealthReviewByUserId_fkey" FOREIGN KEY ("lastHealthReviewByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionRecord" ADD CONSTRAINT "SessionRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionRecord" ADD CONSTRAINT "SessionRecord_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionRecord" ADD CONSTRAINT "SessionRecord_appointmentItemId_fkey" FOREIGN KEY ("appointmentItemId") REFERENCES "AppointmentItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionRecord" ADD CONSTRAINT "SessionRecord_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionRecord" ADD CONSTRAINT "SessionRecord_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionRecord" ADD CONSTRAINT "SessionRecord_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionPhoto" ADD CONSTRAINT "SessionPhoto_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionPhoto" ADD CONSTRAINT "SessionPhoto_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionPhoto" ADD CONSTRAINT "SessionPhoto_sessionRecordId_fkey" FOREIGN KEY ("sessionRecordId") REFERENCES "SessionRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionPhoto" ADD CONSTRAINT "SessionPhoto_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientConsent" ADD CONSTRAINT "ClientConsent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientConsent" ADD CONSTRAINT "ClientConsent_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientConsent" ADD CONSTRAINT "ClientConsent_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
