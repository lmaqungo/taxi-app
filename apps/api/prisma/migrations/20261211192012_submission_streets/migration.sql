-- AlterTable
ALTER TABLE "submission" ADD COLUMN     "destination_street" TEXT,
ADD COLUMN     "origin_street" TEXT;

-- CHECK constraints (added by hand; Prisma has no syntax for them). Spec §4.
-- The street names a roadside end; a rank end uses the rank's name. Existing roadside
-- ends are filled in by `pnpm db:seed` (fillMissingStreets), once the roads are imported.
ALTER TABLE "submission" ADD CONSTRAINT "submission_origin_street_roadside"
  CHECK ("origin_rank_id" IS NULL OR "origin_street" IS NULL);
ALTER TABLE "submission" ADD CONSTRAINT "submission_destination_street_roadside"
  CHECK ("destination_rank_id" IS NULL OR "destination_street" IS NULL);
