import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GetTransactionsQueryDto } from './get-transactions-query.dto';

const errorsFor = (query: Record<string, string>) =>
  validate(plainToInstance(GetTransactionsQueryDto, query));

describe('GetTransactionsQueryDto', () => {
  it('accepts a page the app asks for', async () => {
    expect(await errorsFor({ limit: '100', offset: '0' })).toHaveLength(0);
    expect(await errorsFor({})).toHaveLength(0);
  });

  it.each([
    ['a limit above 100', { limit: '101' }],
    ['a fractional limit', { limit: '1.5' }],
    ['a limit of 0', { limit: '0' }],
    ['a fractional offset', { offset: '0.5' }],
    ['a negative offset', { offset: '-1' }],
  ])('rejects %s', async (_name, query) => {
    expect(await errorsFor(query)).not.toHaveLength(0);
  });
});
