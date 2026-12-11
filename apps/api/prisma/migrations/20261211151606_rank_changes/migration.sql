-- CreateEnum
CREATE TYPE "rank_change_kind" AS ENUM ('rename', 'delete');

-- AlterTable
ALTER TABLE "rank" ADD COLUMN     "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "rank_change" (
    "id" UUID NOT NULL,
    "rank_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "rank_change_kind" NOT NULL,
    "old_name" TEXT NOT NULL,
    "new_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rank_change_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rank_change_rank_id_idx" ON "rank_change"("rank_id");

-- CreateIndex
CREATE INDEX "rank_change_user_id_created_at_idx" ON "rank_change"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "rank_change" ADD CONSTRAINT "rank_change_rank_id_fkey" FOREIGN KEY ("rank_id") REFERENCES "rank"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_change" ADD CONSTRAINT "rank_change_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK (added by hand): a rename has its new name; a delete has none.
ALTER TABLE "rank_change" ADD CONSTRAINT "rank_change_new_name"
  CHECK ((kind = 'rename' AND new_name IS NOT NULL) OR (kind = 'delete' AND new_name IS NULL));
