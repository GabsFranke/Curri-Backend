import type { JobListing } from '../../types/job.types';

/**
 * Matches a *location* that indicates a remote position.
 *
 * Location strings are written to describe where the work happens, so the
 * looser vocabulary ("anywhere", "distributed") is safe here.
 */
export const REMOTE_LOCATION_PATTERN =
  /\b(remote|anywhere|work\s*from\s*home|wfh|distributed|telecommute)\b/i;

/**
 * Matches a *title* that indicates a remote position.
 *
 * Deliberately narrower than {@link REMOTE_LOCATION_PATTERN}: in a job title
 * these words are usually describing the work, not the arrangement. "Senior
 * Distributed Systems Engineer" and "Remote Sensing Engineer" are on-site roles
 * that the location vocabulary would misread, so `distributed` and a bare
 * `remote` are excluded and only explicit arrangement phrasing counts.
 */
export const REMOTE_TITLE_PATTERN =
  /(\bremote\s*(-|\s)?\s*(role|position|job|based|first|friendly|only)\b|\(\s*remote\s*\)|\bwork\s*from\s*home\b|\bwfh\b|\btelecommute\b|\b100%\s*remote\b|\bfully\s*remote\b)/i;

/**
 * Whether a listing is remote.
 *
 * The provider's own {@link JobListing.isRemote} flag wins when present.
 * Otherwise remoteness is inferred from the location and title text:
 * providers without a flag fold it into the location string.
 */
export function inferRemote(
  listing: Pick<JobListing, 'isRemote' | 'location' | 'title'>,
): boolean {
  if (typeof listing.isRemote === 'boolean') {
    return listing.isRemote;
  }
  return (
    REMOTE_LOCATION_PATTERN.test(listing.location ?? '') ||
    REMOTE_TITLE_PATTERN.test(listing.title ?? '')
  );
}
