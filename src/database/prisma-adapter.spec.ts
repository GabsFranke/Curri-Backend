import { PrismaPg } from '@prisma/adapter-pg';
import { prismaAdapter } from './prisma-adapter';

jest.mock('@prisma/adapter-pg', () => ({ PrismaPg: jest.fn() }));

const poolOptions = (): Record<string, unknown> => {
  const calls = (PrismaPg as unknown as jest.Mock).mock.calls as [
    Record<string, unknown>,
  ][];
  return calls[calls.length - 1][0];
};

describe('prismaAdapter pool options', () => {
  const saved = process.env.DB_MAX_CONNECTIONS;

  afterEach(() => {
    if (saved === undefined) delete process.env.DB_MAX_CONNECTIONS;
    else process.env.DB_MAX_CONNECTIONS = saved;
    jest.clearAllMocks();
  });

  it('defaults to 5 connections and a 10 s connection wait', () => {
    delete process.env.DB_MAX_CONNECTIONS;
    prismaAdapter('postgresql://u:p@localhost:5432/db');
    expect(poolOptions()).toMatchObject({
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 300_000,
    });
  });

  it('takes max from DB_MAX_CONNECTIONS', () => {
    process.env.DB_MAX_CONNECTIONS = '8';
    prismaAdapter('postgresql://u:p@localhost:5432/db');
    expect(poolOptions().max).toBe(8);
  });

  it('ignores an unusable DB_MAX_CONNECTIONS', () => {
    process.env.DB_MAX_CONNECTIONS = 'many';
    prismaAdapter('postgresql://u:p@localhost:5432/db');
    expect(poolOptions().max).toBe(5);
  });

  it('lets the caller override the pool', () => {
    prismaAdapter('postgresql://u:p@localhost:5432/db', {
      max: 2,
      connectionTimeoutMillis: 1_000,
    });
    expect(poolOptions()).toMatchObject({
      max: 2,
      connectionTimeoutMillis: 1_000,
    });
  });
});
