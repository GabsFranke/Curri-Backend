import { Prisma } from '@prisma/client';

/**
 * The Postgres SQLSTATE of a failed raw query (P2010), such as `23503` for
 * a foreign key violation. Prisma 7 reports it from the driver adapter, at
 * `meta.driverAdapterError.cause.originalCode`; Prisma 6 had it at
 * `meta.code`. Undefined for any other error.
 */
export function rawQuerySqlState(error: unknown): string | undefined {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2010'
  ) {
    return undefined;
  }
  const adapterError = error.meta?.driverAdapterError as
    { cause?: { originalCode?: unknown } } | undefined;
  const sqlState = adapterError?.cause?.originalCode;
  return typeof sqlState === 'string' ? sqlState : undefined;
}
