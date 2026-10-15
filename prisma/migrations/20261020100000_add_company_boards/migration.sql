-- CreateTable
CREATE TABLE "user_content"."company_boards" (
    "id" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "slug_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "origin" TEXT NOT NULL,
    "company_name" TEXT,
    "company_name_source" TEXT,
    "captures" INTEGER,
    "crawl_id" TEXT,
    "open_jobs" INTEGER,
    "next_refresh_at" TIMESTAMPTZ(3),
    "last_read_at" TIMESTAMPTZ(3),
    "last_read_had_jobs" BOOLEAN NOT NULL DEFAULT false,
    "read_started_at" TIMESTAMPTZ(3),
    "unfinished_reads" INTEGER NOT NULL DEFAULT 0,
    "consecutive_missing" INTEGER NOT NULL DEFAULT 0,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "company_boards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."board_index_sites" (
    "site" TEXT NOT NULL,
    "warm_at" TIMESTAMPTZ(3),
    "search_disabled" BOOLEAN NOT NULL DEFAULT false,
    "last_run_at" TIMESTAMPTZ(3),
    "link_scan_at" TIMESTAMPTZ(3),
    "last_crawl_id" TEXT,
    "crawl_state" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "board_index_sites_pkey" PRIMARY KEY ("site")
);

-- CreateTable
CREATE TABLE "user_content"."background_leases" (
    "name" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "run_key" TEXT NOT NULL,
    "run_started_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "background_leases_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "company_boards_site_next_refresh_at_idx" ON "user_content"."company_boards"("site", "next_refresh_at");

-- CreateIndex
CREATE UNIQUE INDEX "company_boards_site_slug_key_key" ON "user_content"."company_boards"("site", "slug_key");
