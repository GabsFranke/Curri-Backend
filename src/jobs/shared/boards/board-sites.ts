import type { AtsSite } from '../providers/ats/ats-companies';

/**
 * The applicant tracking systems whose company boards the board index
 * keeps, in the order the job reads them.
 */
export const BOARD_SITES = [
  'greenhouse',
  'lever',
  'ashby',
  'smartrecruiters',
] as const satisfies readonly AtsSite[];

/** One site of {@link BOARD_SITES}. */
export type BoardSite = (typeof BOARD_SITES)[number];

/**
 * The hosts of each site's public job boards, whose first path part names
 * the board: `job-boards.greenhouse.io/<slug>`, `jobs.lever.co/<slug>`
 * (`jobs.eu.lever.co/<slug>` is the EU board `eu:<slug>`),
 * `jobs.ashbyhq.com/<slug>`, `jobs.smartrecruiters.com/<slug>`.
 * `boards.greenhouse.io` is Greenhouse's older host for the same boards.
 */
export const BOARD_HOSTS: Readonly<Record<BoardSite, readonly string[]>> = {
  greenhouse: ['job-boards.greenhouse.io', 'boards.greenhouse.io'],
  lever: ['jobs.lever.co', 'jobs.eu.lever.co'],
  ashby: ['jobs.ashbyhq.com'],
  smartrecruiters: ['jobs.smartrecruiters.com'],
};

/** The Lever host whose boards are written `eu:<slug>`. */
export const LEVER_EU_HOST = 'jobs.eu.lever.co';

/**
 * The switch that keeps a site from being read and crawled
 * (`JOBS_GREENHOUSE_DISABLED`, ...).
 */
export function boardSiteSwitch(site: BoardSite): string {
  return `JOBS_${site.toUpperCase()}_DISABLED`;
}

/**
 * Whether `site` is switched off here: its {@link boardSiteSwitch} is
 * `true`. The board index job does not read such a site, and the board
 * stats leave its last run out of their check date.
 */
export function boardSiteDisabled(
  site: BoardSite,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env[boardSiteSwitch(site)] === 'true';
}
