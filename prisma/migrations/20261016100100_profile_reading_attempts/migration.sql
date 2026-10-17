-- AlterTable: how many times a (user, fingerprint, prompt version) reading
-- was started. After 3, a failed reading of that profile is not retried
-- until the profile changes.
ALTER TABLE "user_content"."profile_readings" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 1;
