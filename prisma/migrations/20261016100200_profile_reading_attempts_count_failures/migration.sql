-- profile_readings.attempts now counts failed readings only (taking over a
-- lapsed claim is no failure), so a new claim starts at 0.
ALTER TABLE "user_content"."profile_readings" ALTER COLUMN "attempts" SET DEFAULT 0;
