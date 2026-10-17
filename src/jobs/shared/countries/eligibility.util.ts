import type { JobListing } from '../../types/job.types';

/**
 * Whether candidates in `country` (ISO code) may apply to a listing as far
 * as its reach says: false only for a remote listing restricted to a list
 * of countries without `country`. Worldwide, unknown and on-site listings
 * pass (an on-site job's country is a filter of the feed, not of who may
 * apply).
 *
 * A search for one Location keeps only these: a provider asked for jobs
 * open to Chile may also return jobs of the wider region it searched
 * (Jobicy answers `geo=latam` for Chile with jobs restricted to Mexico).
 */
export function isOpenToCountry(
  listing: Pick<JobListing, 'remoteScope' | 'locationRestrictions'>,
  country: string,
): boolean {
  if (listing.remoteScope !== 'restricted') {
    return true;
  }
  const restrictions = listing.locationRestrictions ?? [];
  return restrictions.length === 0 || restrictions.includes(country);
}
