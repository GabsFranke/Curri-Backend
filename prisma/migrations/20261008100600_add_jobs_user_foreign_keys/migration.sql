-- Jobs For You rows whose user no longer exists in app_users (for example
-- rows recreated by a request in flight during an account deletion) would
-- make the foreign keys below fail, so they are removed first.
DELETE FROM "user_content"."saved_job_searches" AS t
WHERE NOT EXISTS (SELECT 1 FROM "identity_billing"."app_users" AS u WHERE u."auth0_user_id" = t."auth0_user_id");

DELETE FROM "user_content"."jobs_free_match_claims" AS t
WHERE NOT EXISTS (SELECT 1 FROM "identity_billing"."app_users" AS u WHERE u."auth0_user_id" = t."auth0_user_id");

DELETE FROM "user_content"."user_job_states" AS t
WHERE NOT EXISTS (SELECT 1 FROM "identity_billing"."app_users" AS u WHERE u."auth0_user_id" = t."auth0_user_id");

DELETE FROM "user_content"."job_search_runs" AS t
WHERE NOT EXISTS (SELECT 1 FROM "identity_billing"."app_users" AS u WHERE u."auth0_user_id" = t."auth0_user_id");

DELETE FROM "user_content"."job_match_runs" AS t
WHERE NOT EXISTS (SELECT 1 FROM "identity_billing"."app_users" AS u WHERE u."auth0_user_id" = t."auth0_user_id");

DELETE FROM "user_content"."jobs_user_settings" AS t
WHERE NOT EXISTS (SELECT 1 FROM "identity_billing"."app_users" AS u WHERE u."auth0_user_id" = t."auth0_user_id");

-- AddForeignKey
ALTER TABLE "user_content"."saved_job_searches" ADD CONSTRAINT "saved_job_searches_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."jobs_free_match_claims" ADD CONSTRAINT "jobs_free_match_claims_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."user_job_states" ADD CONSTRAINT "user_job_states_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."job_search_runs" ADD CONSTRAINT "job_search_runs_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."job_match_runs" ADD CONSTRAINT "job_match_runs_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."jobs_user_settings" ADD CONSTRAINT "jobs_user_settings_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;
