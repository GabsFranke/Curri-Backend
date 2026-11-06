import { randomUUID } from 'node:crypto';
import { isValidResourceId } from './artifact-management.util';

const v4 = randomUUID;
const V1 = 'c232ab00-9414-11ec-b3c8-9f6bdeced846';
// uuid v5 of "python.org" in the DNS namespace, as in RFC 4122 tooling
const V5 = '886313e1-3b8a-5372-9b90-0c9aee199e5d';

describe('isValidResourceId', () => {
  it.each([
    ['v1', V1],
    ['v4', v4()],
    ['v5, as the seeded demo CVs have', V5],
    ['upper case', v4().toUpperCase()],
  ])('accepts a %s UUID', (_name, id) => {
    expect(isValidResourceId(id)).toBe(true);
  });

  it.each([
    ['text', 'cv-1'],
    ['empty', ''],
    ['the nil UUID', '00000000-0000-0000-0000-000000000000'],
    ['an unknown version', '123e4567-e89b-92d3-a456-426614174000'],
    ['a foreign variant', '123e4567-e89b-42d3-1456-426614174000'],
    ['a UUID with text after it', `${v4()}/../x`],
    ['a UUID with text before it', `x${v4()}`],
  ])('refuses %s', (_name, id) => {
    expect(isValidResourceId(id)).toBe(false);
  });

  it.each([undefined, null, 42, {}, [v4()]])('refuses %p', (id) => {
    expect(isValidResourceId(id)).toBe(false);
  });
});
