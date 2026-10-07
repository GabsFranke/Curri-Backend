import { isJsonObject } from './json-object.util';

describe('isJsonObject', () => {
  it('accepts plain objects', () => {
    expect(isJsonObject({})).toBe(true);
    expect(isJsonObject({ queries: ['react'] })).toBe(true);
  });

  it.each([[null], [undefined], [[]], ['text'], [42], [true]])(
    'rejects %p',
    (value) => {
      expect(isJsonObject(value)).toBe(false);
    },
  );
});
