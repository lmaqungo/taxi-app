-- CreateIndex
CREATE INDEX "vote_user_id_updated_at_idx" ON "vote"("user_id", "updated_at");
