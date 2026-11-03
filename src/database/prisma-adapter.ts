import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';
import { pgConnectionString } from '../common/utils/pg-connection.utils';

/**
 * Prisma 6's pool behavior on `pg`, whose own defaults wait forever for a
 * connection and close idle ones after 10 s. Prisma 6 waited 10 s for a
 * pool slot (`pool_timeout`), which the transaction waits in the jobs
 * services assume; `pg` counts slot wait and connect in one timeout.
 */
const PRISMA_6_POOL: PoolConfig = {
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 300_000,
};

/**
 * Connections per pool: Prisma 6 used cpus * 2 + 1, about 5 on a 2 vCPU
 * Cloud Run instance, where `pg` would default to 10. Read from the
 * environment here, not from the Nest config, because scripts outside Nest
 * build adapters too.
 */
const DEFAULT_MAX_CONNECTIONS = 5;

function maxConnections(): number {
  const configured = Number.parseInt(process.env.DB_MAX_CONNECTIONS ?? '', 10);
  return configured > 0 ? configured : DEFAULT_MAX_CONNECTIONS;
}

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
    max: maxConnections(),
    options: UTC_SESSION,
    ...pool,
    connectionString: databaseUrl ? pgConnectionString(databaseUrl) : undefined,
  });
}
