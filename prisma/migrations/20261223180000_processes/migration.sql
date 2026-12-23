-- CreateEnum
CREATE TYPE "ApplicantStatus" AS ENUM ('NEU', 'EINGELADEN', 'ZUSAGE', 'ABSAGE');

-- CreateEnum
CREATE TYPE "PollStatus" AS ENUM ('OFFEN', 'BESTAETIGT', 'ABGEBROCHEN');

-- CreateEnum
CREATE TYPE "InspectionStatus" AS ENUM ('OFFEN', 'ABGESCHLOSSEN');

-- CreateEnum
CREATE TYPE "InspectionRating" AS ENUM ('OFFEN', 'OK', 'MANGEL', 'GEFAHR');

-- CreateEnum
CREATE TYPE "OwnerReportCycle" AS ENUM ('NONE', 'QUARTERLY', 'YEARLY');

-- AlterTable
ALTER TABLE "InboundEmail" ADD COLUMN     "ticketId" TEXT;

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "ownerReportCycle" "OwnerReportCycle" NOT NULL DEFAULT 'NONE';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "propertyId" TEXT;

-- CreateTable
CREATE TABLE "Offer" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "contractorId" TEXT,
    "company" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "items" TEXT,
    "startDate" TIMESTAMP(3),
    "warrantyYears" INTEGER,
    "fixedPrice" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "accepted" BOOLEAN NOT NULL DEFAULT false,
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Offer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Applicant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "personId" TEXT,
    "firstName" TEXT NOT NULL DEFAULT '',
    "lastName" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "persons" INTEGER,
    "netIncome" DECIMAL(10,2),
    "moveIn" TIMESTAMP(3),
    "documentsOk" BOOLEAN NOT NULL DEFAULT false,
    "message" TEXT,
    "viewingAt" TIMESTAMP(3),
    "status" "ApplicantStatus" NOT NULL DEFAULT 'NEU',
    "inboundEmailId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Applicant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppointmentPoll" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "location" TEXT,
    "note" TEXT,
    "durationMin" INTEGER NOT NULL DEFAULT 60,
    "status" "PollStatus" NOT NULL DEFAULT 'OFFEN',
    "ticketId" TEXT,
    "appointmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppointmentPoll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollSlot" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "start" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PollSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollParticipant" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "email" TEXT,
    "personId" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "answeredAt" TIMESTAMP(3),
    "comment" TEXT,

    CONSTRAINT "PollParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollAnswer" (
    "id" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "yes" BOOLEAN NOT NULL,

    CONSTRAINT "PollAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Inspection" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "inspector" TEXT,
    "note" TEXT,
    "status" "InspectionStatus" NOT NULL DEFAULT 'OFFEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Inspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InspectionItem" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "key" TEXT,
    "label" TEXT,
    "rating" "InspectionRating" NOT NULL DEFAULT 'OFFEN',
    "note" TEXT,
    "ticketId" TEXT,

    CONSTRAINT "InspectionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuildingComponent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER,
    "lifetimeYears" INTEGER,
    "cost" DECIMAL(12,2),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuildingComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LawCheck" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "lawKey" TEXT NOT NULL,
    "doneBy" TEXT,
    "doneAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LawCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractReading" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "documentId" TEXT,
    "leaseId" TEXT,
    "propertyId" TEXT,
    "data" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "endDate" TIMESTAMP(3),
    "noticeBy" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerReport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "periodFrom" TIMESTAMP(3) NOT NULL,
    "periodTo" TIMESTAMP(3) NOT NULL,
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OwnerReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Offer_tenantId_idx" ON "Offer"("tenantId");

-- CreateIndex
CREATE INDEX "Offer_ticketId_idx" ON "Offer"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "Applicant_inboundEmailId_key" ON "Applicant"("inboundEmailId");

-- CreateIndex
CREATE INDEX "Applicant_tenantId_idx" ON "Applicant"("tenantId");

-- CreateIndex
CREATE INDEX "Applicant_unitId_idx" ON "Applicant"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "AppointmentPoll_appointmentId_key" ON "AppointmentPoll"("appointmentId");

-- CreateIndex
CREATE INDEX "AppointmentPoll_tenantId_idx" ON "AppointmentPoll"("tenantId");

-- CreateIndex
CREATE INDEX "PollSlot_pollId_idx" ON "PollSlot"("pollId");

-- CreateIndex

-- CreateIndex
CREATE INDEX "PollParticipant_pollId_idx" ON "PollParticipant"("pollId");

-- CreateIndex
CREATE INDEX "PollAnswer_participantId_idx" ON "PollAnswer"("participantId");

-- CreateIndex
CREATE UNIQUE INDEX "PollAnswer_slotId_participantId_key" ON "PollAnswer"("slotId", "participantId");

-- CreateIndex
CREATE INDEX "Inspection_tenantId_idx" ON "Inspection"("tenantId");

-- CreateIndex
CREATE INDEX "Inspection_propertyId_idx" ON "Inspection"("propertyId");

-- CreateIndex
CREATE INDEX "InspectionItem_inspectionId_idx" ON "InspectionItem"("inspectionId");

-- CreateIndex
CREATE INDEX "BuildingComponent_tenantId_idx" ON "BuildingComponent"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "BuildingComponent_propertyId_kind_key" ON "BuildingComponent"("propertyId", "kind");

-- CreateIndex
CREATE INDEX "LawCheck_tenantId_idx" ON "LawCheck"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "LawCheck_propertyId_lawKey_key" ON "LawCheck"("propertyId", "lawKey");

-- CreateIndex
CREATE INDEX "ContractReading_tenantId_idx" ON "ContractReading"("tenantId");

-- CreateIndex
CREATE INDEX "OwnerReport_tenantId_idx" ON "OwnerReport"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerReport_propertyId_periodFrom_periodTo_key" ON "OwnerReport"("propertyId", "periodFrom", "periodTo");

-- AddForeignKey
ALTER TABLE "InboundEmail" ADD CONSTRAINT "InboundEmail_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Applicant" ADD CONSTRAINT "Applicant_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Applicant" ADD CONSTRAINT "Applicant_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Applicant" ADD CONSTRAINT "Applicant_inboundEmailId_fkey" FOREIGN KEY ("inboundEmailId") REFERENCES "InboundEmail"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentPoll" ADD CONSTRAINT "AppointmentPoll_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppointmentPoll" ADD CONSTRAINT "AppointmentPoll_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollSlot" ADD CONSTRAINT "PollSlot_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "AppointmentPoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollParticipant" ADD CONSTRAINT "PollParticipant_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "AppointmentPoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollAnswer" ADD CONSTRAINT "PollAnswer_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "PollSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollAnswer" ADD CONSTRAINT "PollAnswer_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "PollParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionItem" ADD CONSTRAINT "InspectionItem_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "Inspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuildingComponent" ADD CONSTRAINT "BuildingComponent_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LawCheck" ADD CONSTRAINT "LawCheck_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReading" ADD CONSTRAINT "ContractReading_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReading" ADD CONSTRAINT "ContractReading_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "Lease"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReading" ADD CONSTRAINT "ContractReading_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerReport" ADD CONSTRAINT "OwnerReport_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerReport" ADD CONSTRAINT "OwnerReport_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

