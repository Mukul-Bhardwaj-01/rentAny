-- AlterTable
ALTER TABLE "Item" ADD COLUMN "categories" TEXT[] DEFAULT ARRAY[]::TEXT[];
