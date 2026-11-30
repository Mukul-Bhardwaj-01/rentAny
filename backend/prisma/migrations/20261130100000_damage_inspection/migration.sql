-- CreateEnum
CREATE TYPE "InspectionPhase" AS ENUM ('HANDOVER', 'RETURN');

-- CreateTable
CREATE TABLE "InspectionPhoto" (
    "id" SERIAL NOT NULL,
    "bookingId" INTEGER NOT NULL,
    "phase" "InspectionPhase" NOT NULL,
    "slot" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "analysis" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InspectionPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InspectionPhoto_publicId_key" ON "InspectionPhoto"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "InspectionPhoto_bookingId_phase_slot_key" ON "InspectionPhoto"("bookingId", "phase", "slot");

-- AddForeignKey
ALTER TABLE "InspectionPhoto" ADD CONSTRAINT "InspectionPhoto_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written additions.
-- ---------------------------------------------------------------------------

ALTER TABLE "InspectionPhoto" ADD CONSTRAINT "InspectionPhoto_slot_check" CHECK ("slot" BETWEEN 1 AND 8);
