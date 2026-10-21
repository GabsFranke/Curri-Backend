-- The CV facet backfill's role pass: the user job states that name a
-- tailored CV (most name none), and nothing else, so production can run it
-- by hand without locking writes:
--   CREATE INDEX CONCURRENTLY "user_job_states_tailored_cv_id_idx" ON "user_content"."user_job_states" ("tailored_cv_id") WHERE "tailored_cv_id" IS NOT NULL;
--   npx prisma migrate resolve --applied 20261029100000_user_job_states_tailored_cv_index
--
-- A partial index, so the schema does not declare it and Prisma's differ
-- does not see it. The role pass's queries match on tailored_cv_id with =,
-- which the planner reads as the predicate.
CREATE INDEX "user_job_states_tailored_cv_id_idx"
  ON "user_content"."user_job_states" ("tailored_cv_id")
  WHERE "tailored_cv_id" IS NOT NULL;
