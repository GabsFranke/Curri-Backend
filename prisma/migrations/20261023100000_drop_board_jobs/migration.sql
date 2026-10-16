-- Nothing reads or writes board_jobs any more: board jobs live in
-- job_postings, with board_listings and board_posting_state for what only
-- they have. A database where the board index never ran holds it empty.
DROP TABLE IF EXISTS "user_content"."board_jobs";
