-- Extensions (added by hand): Prisma's shadow database needs them too, so they
-- are created here rather than only in db/initdb.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgrouting;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
CREATE TYPE "role" AS ENUM ('user', 'admin');

-- CreateEnum
CREATE TYPE "submission_state" AS ENUM ('current', 'pending', 'history');

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "role" "role" NOT NULL DEFAULT 'user',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rank" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "location" geometry(Point, 4326) NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "rank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route" (
    "id" UUID NOT NULL,
    "current_submission_id" UUID,
    "round_started_at" TIMESTAMPTZ(3),
    "round_ends_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "route_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "submission" (
    "id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "author_id" TEXT NOT NULL,
    "state" "submission_state" NOT NULL,
    "origin" geometry(Point, 4326) NOT NULL,
    "destination" geometry(Point, 4326) NOT NULL,
    "origin_rank_id" UUID,
    "destination_rank_id" UUID,
    "geometry" geometry(LineString, 4326) NOT NULL,
    "dots" geometry(MultiPoint, 4326) NOT NULL,
    "nickname" TEXT,
    "operating_start" TIME(0),
    "operating_end" TIME(0),
    "operating_note" TEXT,
    "fare_cents" INTEGER,
    "fare_reported_at" TIMESTAMPTZ(3),
    "replaced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vote" (
    "user_id" TEXT NOT NULL,
    "submission_id" UUID NOT NULL,
    "value" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vote_pkey" PRIMARY KEY ("user_id","submission_id")
);

-- CreateTable
CREATE TABLE "report" (
    "id" UUID NOT NULL,
    "reporter_id" TEXT NOT NULL,
    "rank_id" UUID,
    "submission_id" UUID,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" TEXT,

    CONSTRAINT "report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE INDEX "rank_location_idx" ON "rank" USING GIST ("location");

-- CreateIndex
CREATE INDEX "rank_name_idx" ON "rank" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "rank_created_by_id_idx" ON "rank"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "route_current_submission_id_key" ON "route"("current_submission_id");

-- CreateIndex
CREATE INDEX "route_round_ends_at_idx" ON "route"("round_ends_at");

-- CreateIndex
CREATE INDEX "submission_route_id_idx" ON "submission"("route_id");

-- CreateIndex
CREATE INDEX "submission_author_id_idx" ON "submission"("author_id");

-- CreateIndex
CREATE INDEX "submission_origin_rank_id_idx" ON "submission"("origin_rank_id");

-- CreateIndex
CREATE INDEX "submission_destination_rank_id_idx" ON "submission"("destination_rank_id");

-- CreateIndex
CREATE INDEX "submission_geometry_idx" ON "submission" USING GIST ("geometry");

-- CreateIndex
CREATE INDEX "submission_origin_idx" ON "submission" USING GIST ("origin");

-- CreateIndex
CREATE INDEX "submission_destination_idx" ON "submission" USING GIST ("destination");

-- CreateIndex
CREATE UNIQUE INDEX "submission_one_current_per_route" ON "submission"("route_id") WHERE (state = 'current');

-- CreateIndex
CREATE INDEX "vote_submission_id_idx" ON "vote"("submission_id");

-- CreateIndex
CREATE INDEX "report_rank_id_idx" ON "report"("rank_id");

-- CreateIndex
CREATE INDEX "report_submission_id_idx" ON "report"("submission_id");

-- CreateIndex
CREATE INDEX "report_resolved_at_idx" ON "report"("resolved_at");

-- AddForeignKey
ALTER TABLE "rank" ADD CONSTRAINT "rank_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route" ADD CONSTRAINT "route_current_submission_id_fkey" FOREIGN KEY ("current_submission_id") REFERENCES "submission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission" ADD CONSTRAINT "submission_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "route"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission" ADD CONSTRAINT "submission_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission" ADD CONSTRAINT "submission_origin_rank_id_fkey" FOREIGN KEY ("origin_rank_id") REFERENCES "rank"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission" ADD CONSTRAINT "submission_destination_rank_id_fkey" FOREIGN KEY ("destination_rank_id") REFERENCES "rank"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vote" ADD CONSTRAINT "vote_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vote" ADD CONSTRAINT "vote_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "submission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report" ADD CONSTRAINT "report_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report" ADD CONSTRAINT "report_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report" ADD CONSTRAINT "report_rank_id_fkey" FOREIGN KEY ("rank_id") REFERENCES "rank"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report" ADD CONSTRAINT "report_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "submission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CHECK constraints (added by hand; Prisma has no syntax for them). Spec §5.
ALTER TABLE "route" ADD CONSTRAINT "route_round_both_or_neither"
  CHECK (("round_started_at" IS NULL) = ("round_ends_at" IS NULL));

-- Rule 13: 0 < fare <= R500, and a fare always has its reported date.
ALTER TABLE "submission" ADD CONSTRAINT "submission_fare_range"
  CHECK ("fare_cents" IS NULL OR ("fare_cents" > 0 AND "fare_cents" <= 50000));
ALTER TABLE "submission" ADD CONSTRAINT "submission_fare_has_date"
  CHECK ("fare_cents" IS NULL OR "fare_reported_at" IS NOT NULL);
-- Rule 1: if both endpoints are ranks, they are different ranks.
ALTER TABLE "submission" ADD CONSTRAINT "submission_ranks_differ"
  CHECK ("origin_rank_id" IS NULL OR "destination_rank_id" IS NULL OR "origin_rank_id" <> "destination_rank_id");
-- Rule 7: a submission moves to history exactly when it is replaced.
ALTER TABLE "submission" ADD CONSTRAINT "submission_replaced_iff_history"
  CHECK (("state" = 'history') = ("replaced_at" IS NOT NULL));

ALTER TABLE "vote" ADD CONSTRAINT "vote_value" CHECK ("value" IN (-1, 1));

ALTER TABLE "report" ADD CONSTRAINT "report_one_target"
  CHECK (num_nonnulls("rank_id", "submission_id") = 1);
