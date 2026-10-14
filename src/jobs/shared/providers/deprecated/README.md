# Deprecated job sources

Job sources we stopped using or decided not to build, and why. The code of
the ones that were built stays here: it still compiles and its specs still
run, so turning one back on is only a wiring change in
`provider-registry.factory.ts` and `jobs-shared.module.ts`.

Postings already stored keep their `source` value, and their pages keep
working: the search service reads a stored posting before it asks a
provider.

## JSearch (`jsearch.provider.ts`)

Deprecated on 2026-10-14.

- It returned no results for Argentina (`country=ar`).
- It searches one country per call and defaults to the US, so it only
  served US jobs.
- It is in neither the module nor the registry factory. The 216 postings it
  stored stay in `job_postings`.

To re-enable it, add `JSearchProvider` to the `JobsSharedModule` providers
and to the factory's `inject` list, take it as a parameter of
`createProviderRegistry` and register it when `JSEARCH_API_KEY` is set.

## Jooble (never built)

Decided against on 2026-10-14.

- Its API is per country: one regional site and one key per country (for
  example `JOOBLE_ES_API_KEY`).
- That does not fit one search across all of a candidate's Locations.
- The Jooble keys in `.env` are unused.

## Fantastic.jobs (`fantastic-jobs.provider.ts`)

Deprecated on 2026-10-14.

- Its free access is a 7-day trial; after that it is metered and paid.
- It is still built and the registry factory describes it, but it is never
  searched. Any postings it stored keep their terms
  (`syndicationAllowed: false`).

To re-enable it, register it in `createProviderRegistry` instead of
describing it, when `FANTASTICJOBS_API_KEY` is set.

## Remotive (never built)

Decided against on 2026-10-14, after a live test of its free API.

- The free feed (`GET https://remotive.com/api/remote-jobs`) returns the
  same 15 jobs whatever is asked: `limit`, `search` and `category` all gave
  the same response.
- Remotive tells free visitors that they see 0.4% of its jobs, and the free
  feed's jobs are 24 hours late.
- Its terms allow at most 4 fetches a day and require a link back that
  names Remotive.
- Its terms say that showing its jobs in order to collect sign-ups or email
  addresses breaches them. Jobs For You is behind a login.
