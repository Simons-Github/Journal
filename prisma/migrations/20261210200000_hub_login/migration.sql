-- AlterTable
ALTER TABLE "users" ADD COLUMN     "hub_sub" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_hub_sub_key" ON "users"("hub_sub");

