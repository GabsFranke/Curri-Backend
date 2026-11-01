import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';
import { pgConnectionString } from '../common/utils/pg-connection.utils';

/**
 * Prisma 6's pool behavior on `pg`, whose own defaults wait forever for a
 * connection and close idle ones after 10 s: the values Prisma's v7
 * upgrade guide gives to match v6.
 */
const PRISMA_6_POOL: PoolConfig = {
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 300_000,
};

/**
 * Every session in UTC. Prisma 7 binds a `Date` as UTC wall time with no
 * offset (`2026-10-08 10:00:00.123`), so raw SQL that reads it as
 * `timestamptz`, or compares it with a `timestamptz` column, reads it in
 * the session's time zone. Prisma 6 bound the instant itself.
 */
const UTC_SESSION = '-c TimeZone=UTC';

/**
 * The `pg` driver adapter every Prisma 7 client needs, on `databaseUrl`
 * read with libpq's `sslmode` meanings (see {@link pgConnectionString}), as
 * Prisma 6's engine read it. `pool` carries what Prisma 6 took from the URL
 * (`connection_limit`, `pool_timeout`), which `pg` ignores: `max` and
 * `connectionTimeoutMillis`.
 */
export function prismaAdapter(
  databaseUrl: string | undefined = process.env.DATABASE_URL,
  pool: Omit<PoolConfig, 'connectionString'> = {},
): PrismaPg {
  return new PrismaPg({
    ...PRISMA_6_POOL,
    options: UTC_SESSION,
    ...pool,
    connectionString: databaseUrl ? pgConnectionString(databaseUrl) : undefined,
  });
}
