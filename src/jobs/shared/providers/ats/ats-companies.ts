/** The applicant tracking systems whose public job boards are read. */
export type AtsSite = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters';

/** Prefix of a company in `ATS_COMPANIES.lever` whose account is on Lever's EU site. */
export const LEVER_EU_PREFIX = 'eu:';

/** One company whose job board is read. */
export interface AtsCompany {
  /** Its board slug: see {@link ATS_COMPANIES}. */
  slug: string;
  /**
   * The company name shown on its listings when the feed gives none
   * (Lever and Ashby feeds never do); the slug when unset.
   */
  name?: string;
}

/**
 * The companies whose job boards the company-feed providers read, per
 * site. Edit this list to choose them.
 *
 * To add a company, add its board slug: the part of its public job board
 * URL that names it.
 * - Greenhouse: `job-boards.greenhouse.io/<slug>`.
 * - Lever: `jobs.lever.co/<slug>`; a board on Lever's EU site
 *   (`jobs.eu.lever.co/<slug>`) is written `eu:<slug>`.
 * - Ashby: `jobs.ashbyhq.com/<slug>`.
 * - SmartRecruiters: `jobs.smartrecruiters.com/<slug>` (any case).
 *
 * Every slug below was checked live on 2026-10-14: each board answered
 * with open jobs, at least one of them remote outside the US. Lever's
 * `jobgether` is left out on purpose: it is an aggregator that reposts
 * other companies' jobs.
 *
 * A slug that answers 404 (Greenhouse, Lever and Ashby, for an unknown
 * board) is skipped, logged at warn, and not asked again for a day.
 * SmartRecruiters answers an unknown company with an empty list, so a
 * wrong SmartRecruiters slug only shows as a company without jobs.
 */
export const ATS_COMPANIES: Readonly<Record<AtsSite, readonly AtsCompany[]>> = {
  greenhouse: [
    { slug: 'gitlab', name: 'GitLab' },
    { slug: 'canonical', name: 'Canonical' },
    { slug: 'mozilla', name: 'Mozilla' },
    { slug: 'grafanalabs', name: 'Grafana Labs' },
    { slug: 'twilio', name: 'Twilio' },
    { slug: 'coinbase', name: 'Coinbase' },
    { slug: 'stripe', name: 'Stripe' },
    { slug: 'databricks', name: 'Databricks' },
    { slug: 'instacart', name: 'Instacart' },
    { slug: 'webflow', name: 'Webflow' },
    { slug: 'anthropic', name: 'Anthropic' },
    { slug: 'samsara', name: 'Samsara' },
    { slug: 'jetbrains', name: 'JetBrains' },
    { slug: 'gympass', name: 'Wellhub' },
    { slug: 'tailscale', name: 'Tailscale' },
  ],
  lever: [
    { slug: 'spotify', name: 'Spotify' },
    { slug: 'binance', name: 'Binance' },
    { slug: 'veeva', name: 'Veeva' },
    { slug: 'ciandt', name: 'CI&T' },
    { slug: 'aircall', name: 'Aircall' },
    { slug: 'qonto', name: 'Qonto' },
    { slug: 'shieldai', name: 'Shield AI' },
    { slug: 'outreach', name: 'Outreach' },
    { slug: 'sonatype', name: 'Sonatype' },
    { slug: 'toptal', name: 'Toptal' },
    { slug: 'kavak', name: 'Kavak' },
    { slug: 'metabase', name: 'Metabase' },
    { slug: 'jumpcloud', name: 'JumpCloud' },
    { slug: 'appen', name: 'Appen' },
    { slug: 'matillion', name: 'Matillion' },
  ],
  ashby: [
    { slug: 'linear', name: 'Linear' },
    { slug: 'posthog', name: 'PostHog' },
    { slug: 'supabase', name: 'Supabase' },
    { slug: 'cursor', name: 'Cursor' },
    { slug: 'cohere', name: 'Cohere' },
    { slug: 'elevenlabs', name: 'ElevenLabs' },
    { slug: 'sanity', name: 'Sanity' },
    { slug: 'n8n', name: 'n8n' },
    { slug: '1password', name: '1Password' },
    { slug: 'clickhouse', name: 'ClickHouse' },
    { slug: 'langchain', name: 'LangChain' },
    { slug: 'deepgram', name: 'Deepgram' },
    { slug: 'temporal', name: 'Temporal' },
    { slug: 'kraken.com', name: 'Kraken' },
    { slug: 'oyster', name: 'Oyster' },
  ],
  smartrecruiters: [
    { slug: 'ServiceNow', name: 'ServiceNow' },
    { slug: 'BoschGroup', name: 'Bosch Group' },
    { slug: 'Experian', name: 'Experian' },
    { slug: 'DeliveryHero', name: 'Delivery Hero' },
    { slug: 'Endava', name: 'Endava' },
    { slug: 'Canva', name: 'Canva' },
    { slug: 'WesternDigital', name: 'Western Digital' },
    { slug: 'Freshworks', name: 'Freshworks' },
    { slug: 'Devoteam', name: 'Devoteam' },
    { slug: 'NielsenIQ', name: 'NielsenIQ' },
    { slug: 'Gameloft', name: 'Gameloft' },
    { slug: 'KeywordsStudios', name: 'Keywords Studios' },
    { slug: 'AveryDennison', name: 'Avery Dennison' },
    { slug: 'Continental', name: 'Continental' },
    { slug: 'Sodexo', name: 'Sodexo' },
  ],
};

/**
 * The distinct slugs of `companies`, in list order (a slug listed twice
 * would return its jobs twice).
 */
export function atsSlugs(companies: readonly AtsCompany[]): string[] {
  return [
    ...new Set(
      companies.map((company) => company.slug.trim()).filter((slug) => slug),
    ),
  ];
}

/**
 * The display name of the company of `slug` in `companies`; `fallback`
 * (default the slug) when unset.
 */
export function atsCompanyName(
  companies: readonly AtsCompany[],
  slug: string,
  fallback: string = slug,
): string {
  const name = companies
    .find((company) => company.slug.trim() === slug)
    ?.name?.trim();
  return name ? name : fallback;
}
