-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'LISTING_REJECTED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN "lastListingAttemptAt" TIMESTAMP(3);
