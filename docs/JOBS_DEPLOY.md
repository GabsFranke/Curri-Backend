# Jobs features: production runbook

What production needs for the jobs features (Jobs For You, the public job board and the `curri-board-index` Cloud Run Job): the manual steps, every environment variable the jobs code reads, and how the service and the job read their settings from one secrets file.

Written 2026-10-17. Defaults are copied from the code. The commands come from the jobs plans; where a plan leaves a point open, this file says so instead of choosing.

## 1. Manual steps

### 1.1 Migrations

The image never runs migrations. Apply the pending ones to the production database by hand, before the first run of the board index job and before the web service that needs them goes live:

```sh
npx prisma migrate status    # lists the pending migrations
npx prisma migrate deploy    # applies every pending one, in name order
```

The migrations `main` does not have yet (checked against `origin/main` at `a599094`), in name order:

```
20260922110000_add_job_requirements_cache
20260922120000_add_hidden_jobs
20261007200942_drop_redundant_job_hash_index
20261007201027_add_saved_job_searches
20261007201055_add_saved_jobs
20261007201122_add_job_match_results
20261007210128_add_jobs_free_match_claims
20261008100000_add_job_postings_and_query_log
20261008100100_add_user_job_states
20261008100200_add_job_runs
20261008100300_add_jobs_user_settings
20261008100400_add_saved_search_sort
20261008100500_drop_v1_job_tables
20261008100600_add_jobs_user_foreign_keys
20261009100000_add_posting_seniority_and_years
20261009200000_add_posting_reach_and_search_locations
20261010100000_add_posting_description_complete
20261011100000_add_currency_rates_and_usd_salaries
20261011200000_add_job_state_custom_description
20261012100000_add_posting_salary_period
20261013100000_add_currency_rate_pending
20261014100000_add_jobs_score_settings
20261014100100_add_match_run_queue
20261014100200_add_search_run_auto_score
20261015100000_clear_excerpt_scores
20261016100000_jobs_scoring_v3_shadow
20261016100100_profile_reading_attempts
20261016100200_profile_reading_attempts_count_failures
20261017100000_jobs_scoring_live
20261018100000_jobs_scoring_judge
20261019100000_jobs_ai_query_reasons
20261020100000_add_company_boards
20261020100100_add_board_jobs
20261021100000_job_postings_search_words
20261021100100_job_postings_catalog_indexes
20261022100000_board_listings_and_state
20261023100000_drop_board_jobs
20261024100000_job_postings_latest_idx
```

Added on `develop` after that list: `20261025100000_jobs_free_scores` (the 25 free scores: `jobs_free_match_claims.jobs_used`, `DEFAULT 25`, so every existing claim and every claim the previous revision still writes during the rollout counts as all 25 used; it also marks every ended free run settled, so the recovery gives nothing back for the free match runs that ended before). Apply it before the web service that reads `jobs_used` goes live; the previous revision keeps working on it until the new one takes over.

`20261008100500_drop_v1_job_tables` drops `hidden_jobs`, `job_match_results` and `saved_jobs`, the v1 tables that `20260922120000`, `20261007201055` and `20261007201122` create. `20261020100100_add_board_jobs` creates `board_jobs` and `20261023100000_drop_board_jobs` drops it.

**Indexes the plans build by hand, `CONCURRENTLY`.** Two migrations hold only indexes, so production can build them without locking writes on `job_postings`:

1. `20261021100100_job_postings_catalog_indexes`: each of its seven statements as `CREATE INDEX CONCURRENTLY` (outside a transaction), then:

   ```sh
   npx prisma migrate resolve --applied 20261021100100_job_postings_catalog_indexes
   ```

   The statements are in `prisma/migrations/20261021100100_job_postings_catalog_indexes/migration.sql`: `job_postings_search_words_idx`, `job_postings_board_search_idx`, `job_postings_undescribed_idx`, `job_postings_closed_idx`, `job_postings_underived_idx`, `job_postings_salary_idx`, `job_postings_link_scan_idx`.

2. `20261024100000_job_postings_latest_idx`, after the other migrations and the board index job's first fill:

   ```sql
   CREATE INDEX CONCURRENTLY "job_postings_latest_idx" ON "user_content"."job_postings" ((coalesce("posted_at", "first_seen_at")) DESC, "id");
   ```

   ```sh
   npx prisma migrate resolve --applied 20261024100000_job_postings_latest_idx
   ```

Open point, not settled by the plans: `migrate deploy` applies every pending migration, so if it runs while one of these two is still pending, it builds that migration's indexes itself with plain `CREATE INDEX`. The plans do not say how to order the hand-built indexes against `migrate deploy`; the owner decides.

### 1.2 Web service settings

- **`TRUST_PROXY_HOPS=1`** (2 if a load balancer sits in front of Cloud Run). Without it Express trusts no proxy, `req.ip` is the proxy's address, every request straight from a browser shares one rate-limit bucket, and those searches have no end user, so Careerjet is skipped.
- **`JOBS_SSR_SHARED_KEY`** on both services, the same value. The frontend reads it server side only (`lib/jobs/publicJobsServer.ts`), from its own secrets (`curri-frontend-secrets` on the frontend's `main`), never as a `NEXT_PUBLIC_` variable. Without it, or with different values, the server-rendered board pages share one rate-limit bucket and their searches have no end user.
- **The boot check.** With `NODE_ENV=production` the web service logs one error at startup for each of: `TRUST_PROXY_HOPS` unset or 0 (0 trusts no proxy either), `JOBS_SSR_SHARED_KEY` unset, `JOBS_SSR_SHARED_KEY` shorter than 32 characters (`src/common/utils/production-config.utils.ts`). It never logs the key and starts anyway. A board request that forwards a visitor without the right key logs one warn at most once a minute (`src/jobs/shared/services/search-client.util.ts`).
- **Where to set them.** In the one secrets file, `curri-backend-secrets` (one `KEY=value` per line), which the service and the board index job both mount at `/secrets/app-env` and copy to `/app/.env` when they start (section 3). Every backend setting lives there; a new version reaches an instance or a job run that starts after it, so redeploy to apply it to running instances. A variable added by hand on the service as a secret reference is removed by the next deploy's `--set-secrets`.

### 1.3 The board index job

The job is deployed by its `cloudbuild.yaml` step (`gcloud run jobs deploy curri-board-index`), so each build updates its image. Then, once, by hand:

1. **Service account.** The job runs as the project's default compute account unless its step passes `--service-account`. Find the account the service runs as:

   ```sh
   gcloud run services describe curri-backend --region=us-central1 --format='value(spec.template.spec.serviceAccountName)'
   ```

   An empty answer means the default compute account, `PROJECT_NUMBER-compute@developer.gserviceaccount.com`. If it is another account, add `--service-account=<that address>` to the job step, so the job reads the secrets the service reads.

2. **Settings shared with the service.** The job reads the service's secrets file, so the board switches (`JOBS_<NAME>_DISABLED`) and `JOBS_MAX_POSTING_AGE_DAYS` set there reach both. Check that none is set on the service by hand as a plain variable, which the job would not see:

   ```sh
   gcloud run services describe curri-backend --region=us-central1 --format='yaml(spec.template.spec.containers[0].env)'
   ```

   Move any `JOBS_` variable found there into `curri-backend-secrets`.

3. **Cloud Scheduler and the first run:**

   ```sh
   PROJECT_ID=$(gcloud config get-value project)
   gcloud services enable cloudscheduler.googleapis.com
   gcloud iam service-accounts create curri-board-index-scheduler --display-name="Starts the board index job"
   gcloud run jobs add-iam-policy-binding curri-board-index --region=us-central1 \
     --member="serviceAccount:curri-board-index-scheduler@${PROJECT_ID}.iam.gserviceaccount.com" \
     --role=roles/run.invoker
   gcloud scheduler jobs create http curri-board-index-daily \
     --location=us-central1 \
     --schedule="0 6 * * *" --time-zone="Etc/UTC" \
     --uri="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/us-central1/jobs/curri-board-index:run" \
     --http-method=POST \
     --oauth-service-account-email="curri-board-index-scheduler@${PROJECT_ID}.iam.gserviceaccount.com"
   gcloud run jobs execute curri-board-index --region=us-central1   # start the backfill now
   ```

   Pause or resume with `gcloud scheduler jobs pause|resume curri-board-index-daily --location=us-central1`.

A run whose steps finish or reach the stop time ends with the daily jobs cleanup (expired requirement rows, query-log entries older than 7 days, postings unseen for 90 days that no board lists and no feed holds); a run SIGTERM stopped skips it, and a failed cleanup is logged and does not change the exit code. The web service also runs the same cleanup at 03:15 server time in process; running it twice is harmless.

Locally: `npm run jobs:board-index` runs the same entrypoint against the `DATABASE_URL` of the shell or `.env`.

### 1.4 CPU between requests

Search and match runs start in process after the request's 202 (`src/jobs/dashboard/runs/job-run.scheduler.ts`), and their 60 s lease is renewed every 15 s. With request-based CPU allocation a worker is throttled once the response is sent, its lease expires and the next read marks the run `INTERRUPTED`; the match queue sweeper (every minute), the 03:15 cleanup and the 6 h exchange-rate refresh also run on in-process timers. So the service step passes `--no-cpu-throttling` (decided 2026-10-17): an instance keeps its CPU, and is billed, for as long as it is up, and idle instances still shut down because no `--min-instances` is set. While no instance is up, the in-process timers do not fire; the board index job runs the daily cleanup anyway (1.3). The board index job needs no such flag: a Cloud Run Job has its CPU for its whole run. The alternative, should the cost matter later, is a task queue (Cloud Tasks) that sends each run's work as a request.

On shutdown (SIGTERM on deploys and scale-in) the web service runs its shutdown hooks: no new run worker starts, the sweeper and the cleanup stop their cron, and running workers are left to their leases.

### 1.5 Fixed outbound IP (Careerjet)

Careerjet answers only requests from IP addresses registered with it. The web service therefore sends every outbound request from one static IP, `35.184.137.44` (set up 2026-10-17):

- `curri-egress-ip`: the reserved static external IP in us-central1.
- `curri-router` with `curri-nat`: Cloud NAT on the `default` network for the primary range of the `default` subnet, using only that IP. Private Google Access is on for that subnet, so traffic to Google APIs does not go through the NAT.
- The service step uses Direct VPC egress on that subnet with `--vpc-egress=all-traffic` (instead of the VPC connector).
- With all traffic sent to the VPC, Cloud Run's built-in Cloud SQL socket (`/cloudsql/...`) does not connect (a known limitation), so `DATABASE_URL` in `curri-backend-secrets` names the instance's private IP, `10.85.0.3:5432`, with `sslmode=require`. The board index job keeps its VPC connector with `private-ranges-only`; it reaches the same private IP through it and calls no keyed source, so it needs no fixed IP.
- Prisma reads `sslmode=require` as libpq does (encrypted, certificate not verified). The LangGraph checkpointer opens its own `pg` pool, and `pg` alone reads `require` as `verify-full`, which rejects the instance's certificate ("unable to verify the first certificate") and fails every chat. So the checkpointer adds `uselibpqcompat=true` to the URL (`src/common/utils/pg-connection.utils.ts`).

A Careerjet 403 that names an IP other than `35.184.137.44` means a request left another way, for example a deploy that put the connector back.

## 2. Environment variables

"Service" is the `curri-backend` web service, "Job" the `curri-board-index` job. Required means production does not work as intended without it; every other variable is optional and has the default shown. Times are in milliseconds unless the name says otherwise.

### 2.1 Process

| Variable | Default | What it does | Required | Secret | Read by |
|---|---|---|---|---|---|
| `NODE_ENV` | none | `production`: JSON logs, the boot check (1.2), the fixture source refused. `test`: the jobs crons, timers and backfill do not start. | Yes (`production`) | No | Service, Job |
| `DATABASE_URL` | none | The PostgreSQL database (`prisma/schema.prisma`). | Yes | Yes | Service, Job |
| `LOG_LEVEL` | `info` | Log level (`src/logger/logger.service.ts`). | No | No | Service, Job |
| `TRUST_PROXY_HOPS` | unset: no proxy trusted | Express `trust proxy` hops, so `req.ip` is the visitor's address; a whole number, anything else stops the boot. | Yes (1 on Cloud Run) | No | Service |
| `CLOUD_RUN_EXECUTION` | a random UUID | Set by Cloud Run: the run key every attempt of one execution shares, so a retry keeps the first attempt's stop time. | Set by Cloud Run | No | Job |

### 2.2 Public board and the SSR server

| Variable | Default | What it does | Required | Secret | Read by |
|---|---|---|---|---|---|
| `JOBS_SSR_SHARED_KEY` | unset: no request is trusted as the SSR server | The key the Next.js server sends in `x-curri-ssr-key`; with it, the visitor's IP and User-Agent it forwards pick the rate-limit bucket and the search's end user. Same value on the frontend; at least 32 characters. | Yes | Yes | Service |
| `JOBS_ALLOW_PRIVATE_CLIENT_IP` | off | `true` passes a non-public end-user IP on (local development); otherwise such a search has no end user and Careerjet is skipped. | No (leave unset) | No | Service |

### 2.3 Searches and runs

| Variable | Default | What it does | Required | Secret | Read by |
|---|---|---|---|---|---|
| `JOBS_MAX_POSTING_AGE_DAYS` | `30` | Keeps paid quota on recent jobs: the paid APIs bring in jobs this recent only (OpenWeb Ninja and Jobven ask for no older one, Reed returns none of the older results it gets), and a search asks a source whose pages cost a request for a further page only after a page with a job this recent (the board index, which costs nothing, pages on regardless). It sets no age on the board or searches: they show every open job stored, of any age (the signed-in inbox's default posted-within view is a separate filter). The job describes jobs within this age first and counts them for a site's warm check. A positive number. | No | No | Service, Job |
| `JOBS_QUERY_LOG_TTL_MINUTES` | `15` | Query-log freshness of a source without its own TTL. A positive integer. | No | No | Service |
| `JOBS_PROVIDER_BUDGET_MAX_CALLS` | `60` | Most requests to each source per user in a 10 minute window. A positive integer. | No | No | Service |
| `JOBS_PAGING_BUDGET_MAX_CALLS` | half the budget | Pages after the first are reserved only while a source's used budget stays within this. An integer from 0, at most the budget. | No | No | Service |
| `JOBS_MAX_PAGES_PER_QUERY` | `3` | Most pages one search reads from a paging source (a source's own limit may be lower). A positive integer. | No | No | Service |
| `JOBS_PROVIDER_QUOTA_RECHECK_MS` | `21600000` (6 h) | Pause of a paid source whose allowance ran out when no reset time is known (TheirStack, Jobven, SerpApi, the OpenWeb Ninja sources). | No | No | Service |
| `JOBS_MATCH_CONCURRENCY` | `4` | Jobs of one match batch evaluated at once (each: its posting reading, then its judge call), 1 to 8. | No | No | Service |
| `JOBS_EXTRACTION_MAX_INFLIGHT` | `3` | Quality-model extraction calls in flight per process, 1 to 16. | No | No | Service |
| `JOBS_JUDGE_MAX_INFLIGHT` | `6` | Judge calls in flight per process, 1 to 32. | No | No | Service |
| `JOBS_POSTING_BACKFILL_DISABLED` | off | `true` skips the startup backfill of derived posting columns (`seniority`, `min_years_experience`, `search_words`). | No | No | Service |
| `JOBS_FIXTURE_PROVIDER` | off | `true` registers the dev fixture source; ignored with a warning in production. | No (leave unset) | No | Service |

### 2.4 Source switches

`true` keeps a source from being searched (it is only described, so its stored postings keep their attribution). Default: on.

| Variable | Source | Read by |
|---|---|---|
| `JOBS_GREENHOUSE_DISABLED` | Greenhouse | Service, Job (its boards are not read) |
| `JOBS_LEVER_DISABLED` | Lever | Service, Job (its boards are not read) |
| `JOBS_ASHBY_DISABLED` | Ashby | Service, Job (its boards are not read) |
| `JOBS_SMARTRECRUITERS_DISABLED` | SmartRecruiters | Service, Job (its boards are not read) |
| `JOBS_HIMALAYAS_DISABLED` | Himalayas | Service |
| `JOBS_JOBICY_DISABLED` | Jobicy | Service |
| `JOBS_REMOTEOK_DISABLED` | RemoteOK | Service |
| `JOBS_WORKABLE_DISABLED` | Workable | Service |
| `JOBS_THEIRSTACK_DISABLED` | TheirStack | Service |
| `JOBS_CAREERJET_DISABLED` | Careerjet | Service |
| `JOBS_JOBVEN_DISABLED` | Jobven | Service |
| `JOBS_REED_DISABLED` | Reed | Service |
| `JOBS_SERPAPI_DISABLED` | SerpApi (Google Jobs) | Service |
| `JOBS_INDEED_DISABLED` | Indeed (OpenWeb Ninja) | Service |
| `JOBS_LINKEDIN_DISABLED` | LinkedIn (OpenWeb Ninja) | Service |
| `JOBS_GOOGLEJOBS_DISABLED` | Google Jobs (OpenWeb Ninja) | Service |
| `JOBS_BING_DISABLED` | Bing Jobs (OpenWeb Ninja) | Service |
| `JOBS_MONSTER_DISABLED` | Monster (OpenWeb Ninja) | Service |
| `JOBS_GLASSDOOR_DISABLED` | Glassdoor (OpenWeb Ninja) | Service |
| `JOBS_ZIPRECRUITER_DISABLED` | ZipRecruiter (OpenWeb Ninja; US and Canada only) | Service |

### 2.5 Keyed sources

A keyed source is searched only when its key is set (and its switch is not `true`). Without its key a source is skipped, logged once at startup for TheirStack, Jobven, Reed and SerpApi, and in one line for the seven OpenWeb Ninja sources; Careerjet without its key is skipped without a log line.

| Variable | Default | What it does | Required | Secret |
|---|---|---|---|---|
| `THEIRSTACK_API_KEY` | none | TheirStack API key. | For TheirStack | Yes |
| `CAREERJET_API_KEY` | none | Careerjet API key. | For Careerjet | Yes |
| `CAREERJET_REFERER` | none | The site registered with Careerjet, sent as `Referer`; without it Careerjet is not registered (a warning is logged). | With `CAREERJET_API_KEY` | No |
| `JOBVEN_API_KEY` | none | Jobven API key. | For Jobven | Yes |
| `REED_API_KEY` | none | Reed API key (UK searches only). | For Reed | Yes |
| `SERPAPI_API_KEY` | none | SerpApi API key (Google Jobs). | For SerpApi | Yes |
| `OPENWEBNINJA_API_KEY` | none | OpenWeb Ninja API key, one for its Real-Time Indeed Data, Real-Time LinkedIn Data and Real-Time Jobs Data APIs (Indeed, LinkedIn, Google Jobs, Bing, Monster, Glassdoor, ZipRecruiter). | For those seven | Yes |

All read by the service only.

### 2.6 Source tuning

All optional, read by the service only. A `*_MIN_INTERVAL_MS` is the shortest gap between two request starts to that source (0 disables spacing). A `*_QUERY_TTL_MS` is how long a logged query stays fresh, and a `*_FEED_TTL_MS` how long a fetched feed stays fresh (0 or an invalid value: the default).

| Variable | Default |
|---|---|
| `GREENHOUSE_FEED_TTL_MS` | `21600000` (6 h) |
| `GREENHOUSE_MIN_INTERVAL_MS` | `500` |
| `LEVER_FEED_TTL_MS` | `21600000` (6 h) |
| `LEVER_MIN_INTERVAL_MS` | `500` (per host) |
| `ASHBY_FEED_TTL_MS` | `21600000` (6 h) |
| `ASHBY_MIN_INTERVAL_MS` | `500` |
| `SMARTRECRUITERS_FEED_TTL_MS` | `21600000` (6 h) |
| `SMARTRECRUITERS_MAX_DETAILS` | `20` (most posting details read for one search) |
| `SMARTRECRUITERS_MIN_INTERVAL_MS` | `1000` |
| `HIMALAYAS_API_BASE_URL` | `https://himalayas.app` |
| `HIMALAYAS_QUERY_TTL_MS` | `21600000` (6 h) |
| `HIMALAYAS_MIN_INTERVAL_MS` | `1000` |
| `JOBICY_API_BASE_URL` | `https://jobicy.com` |
| `JOBICY_QUERY_TTL_MS` | `10800000` (3 h) |
| `JOBICY_MIN_INTERVAL_MS` | `1000` |
| `REMOTEOK_FEED_TTL_MS` | `3600000` (1 h) |
| `REMOTEOK_MIN_INTERVAL_MS` | `2000` |
| `WORKABLE_MIN_INTERVAL_MS` | `2000` |
| `THEIRSTACK_MAX_AGE_DAYS` | `30` (oldest posting searched; 0 is today only) |
| `THEIRSTACK_QUERY_TTL_MS` | `86400000` (24 h) |
| `THEIRSTACK_MIN_INTERVAL_MS` | `300` |
| `CAREERJET_API_BASE_URL` | `https://search.api.careerjet.net` |
| `CAREERJET_QUERY_TTL_MS` | `21600000` (6 h) |
| `CAREERJET_MIN_INTERVAL_MS` | `1000` |
| `JOBVEN_QUERY_TTL_MS` | `86400000` (24 h) |
| `JOBVEN_MIN_INTERVAL_MS` | `1000` |
| `REED_MIN_INTERVAL_MS` | `250` |
| `SERPAPI_QUERY_TTL_MS` | `86400000` (24 h) |
| `SERPAPI_MIN_INTERVAL_MS` | `1000` |
| `OPENWEBNINJA_QUERY_TTL_MS` | `86400000` (24 h), every OpenWeb Ninja source |
| `OPENWEBNINJA_MIN_INTERVAL_MS` | `1000`, per OpenWeb Ninja source |

The board index job reads none of these: its readers have their own clients, one request a second per site.

### 2.7 Exchange rates

| Variable | Default | What it does | Required | Secret | Read by |
|---|---|---|---|---|---|
| `EXCHANGE_RATES_URL` | `https://open.er-api.com/v6/latest/USD` | The daily exchange-rate endpoint. | No | No | Service |
| `EXCHANGE_RATES_DISABLED` | off | `true` turns fetching off; the stored rates are still loaded and reloaded. | No | No | Service |

### 2.8 Read but not used

Fantastic.jobs is deprecated (`src/jobs/shared/providers/deprecated/README.md`): its provider is built, so it reads `FANTASTICJOBS_API_KEY`, `FANTASTIC_JOBS_API_BASE_URL` (default `https://data.fantastic.jobs`), `FANTASTIC_JOBS_LIMIT` (default `25`, 1 to 1000), `FANTASTIC_MIN_INTERVAL_MS` (default `500`) and `FANTASTIC_QUERY_TTL_MS` (default `21600000`), but it is never searched. The JSearch provider in the same folder is not provided by any module, so `JSEARCH_API_KEY`, `JSEARCH_API_HOST` and `JSEARCH_MIN_INTERVAL_MS` are never read.

`src/main.ts` also reads `PORT`, `GLOBAL_PREFIX`, `CORS_ORIGIN` and the `LEMON_SQUEEZY_*` settings, and `src/common` reads `AUTH0_ACTION_API_KEY` and `PUPPETEER_EXECUTABLE_PATH`; none of them is specific to the jobs features.

## 3. One secrets file for the service and the job

Every backend setting lives in one Secret Manager secret, `curri-backend-secrets`, a `KEY=value` file. `cloudbuild.yaml` mounts it at `/secrets/app-env` on both, as `main` does (`git show origin/main:cloudbuild.yaml`, checked at `a599094`):

- **The service** (`gcloud run deploy curri-backend`) passes `--set-secrets=/secrets/app-env=curri-backend-secrets:latest`, and the Dockerfile's `CMD` (the same as `main`'s) copies the file to `/app/.env` before it starts the app (`cat /secrets/app-env > /app/.env && ... exec node dist/src/main.js`).
- **The board index job** (`gcloud run jobs deploy curri-board-index`) mounts the same file. It overrides the image's command, so it makes the same copy itself:

  ```yaml
        - '--command=sh'
        - '--args=-c,cat /secrets/app-env > /app/.env && exec node dist/src/board-index.main.js'
        ...
        - '--set-secrets=/secrets/app-env=curri-backend-secrets:latest'
  ```

Notes:

- `--args` is split on commas into `-c` and the command, which has no comma.
- `exec` makes node the process Cloud Run sends SIGTERM to, so a stopped run still releases its lease.
- Both load `/app/.env` through `ConfigModule.forRoot`, which runs before any service reads a setting (the jobs code reads `process.env` in constructors and functions, never at import). A variable set on the service or the job itself (`--set-env-vars`) wins over the file.
- The file must carry what the job reads as well as what the service reads (section 2): for the job, `DATABASE_URL`, `NODE_ENV`, `LOG_LEVEL`, the four board switches and `JOBS_MAX_POSTING_AGE_DAYS`.
- Add `--service-account=<address>` to the job step if the check of 1.3 found one.
- Since `cloudbuild.yaml` and the Dockerfile now match `main` apart from the added job step, merging `develop` into `main` should bring no conflict in them.
