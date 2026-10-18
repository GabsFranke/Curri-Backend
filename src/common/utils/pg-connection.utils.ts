/**
 * `DATABASE_URL` for a `pg` pool, read with libpq's `sslmode` meanings, as
 * Prisma reads it. Without `uselibpqcompat=true`, `pg-connection-string`
 * treats `sslmode=require` as `verify-full`, and the Cloud SQL private IP's
 * certificate, signed by the instance's own CA, fails with "unable to verify
 * the first certificate". With it, `require` encrypts without verifying,
 * and a URL with no `sslmode` (local, socket) still uses no TLS.
 *
 * The flag is appended as text, not through `URL`, so the URL shapes `pg`
 * accepts and `URL` rejects or rewrites (an empty host before `?host=`, a
 * password with unencoded characters) reach `pg` as they were. A bare socket
 * path and a URL that already sets the flag are returned unchanged.
 */
export function pgConnectionString(databaseUrl: string): string {
  if (databaseUrl.startsWith('/') || /[?&]uselibpqcompat=/i.test(databaseUrl)) {
    return databaseUrl;
  }
  const separator = databaseUrl.includes('?') ? '&' : '?';
  return `${databaseUrl}${separator}uselibpqcompat=true`;
}
