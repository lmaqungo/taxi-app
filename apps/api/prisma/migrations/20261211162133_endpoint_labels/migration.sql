-- AlterTable
ALTER TABLE "submission" ADD COLUMN     "destination_label" TEXT,
ADD COLUMN     "origin_label" TEXT;

-- CHECK constraints (added by hand; Prisma has no syntax for them). Spec §4, §5.
-- A label names a roadside end; a rank end uses the rank's name.
ALTER TABLE "submission" ADD CONSTRAINT "submission_origin_label_roadside"
  CHECK ("origin_rank_id" IS NULL OR "origin_label" IS NULL);
ALTER TABLE "submission" ADD CONSTRAINT "submission_destination_label_roadside"
  CHECK ("destination_rank_id" IS NULL OR "destination_label" IS NULL);
-- Labels are short free text, 1–60 characters (§4 [S]; ENDPOINT_LABEL_MAX in @taxi/shared).
ALTER TABLE "submission" ADD CONSTRAINT "submission_origin_label_length"
  CHECK ("origin_label" IS NULL OR char_length("origin_label") BETWEEN 1 AND 60);
ALTER TABLE "submission" ADD CONSTRAINT "submission_destination_label_length"
  CHECK ("destination_label" IS NULL OR char_length("destination_label") BETWEEN 1 AND 60);
-- Rule 1: origin and destination at least 50 m apart, measured in metres (ENDPOINTS_MIN_APART_M).
ALTER TABLE "submission" ADD CONSTRAINT "submission_endpoints_apart"
  CHECK (ST_Distance("origin"::geography, "destination"::geography) >= 50);
