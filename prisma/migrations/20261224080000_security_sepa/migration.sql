-- Zweiter Faktor (TOTP): Geheimnis verschlüsselt, Wiederherstellungscodes nur als Hash
ALTER TABLE "User" ADD COLUMN "totpSecretEnc" TEXT;
ALTER TABLE "User" ADD COLUMN "totpEnabledAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "totpLastStep" INTEGER;
ALTER TABLE "User" ADD COLUMN "totpRecovery" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- SEPA-Lastschrift: Angaben des Gläubigers
ALTER TABLE "Tenant" ADD COLUMN "sepaCreditorId" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "sepaCreditorName" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "sepaAccountId" TEXT;
