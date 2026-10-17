import {
  JOBS_SSR_KEY_MIN_LENGTH,
  productionConfigErrors,
} from '../production-config.utils';

describe('productionConfigErrors', () => {
  const KEY = 'k'.repeat(JOBS_SSR_KEY_MIN_LENGTH);
  const ready = {
    NODE_ENV: 'production',
    TRUST_PROXY_HOPS: '1',
    JOBS_SSR_SHARED_KEY: KEY,
  };

  it('finds nothing missing when production has both settings', () => {
    expect(JOBS_SSR_KEY_MIN_LENGTH).toBe(32);
    expect(productionConfigErrors(ready)).toEqual([]);
  });

  it.each(['development', 'staging', 'test', undefined])(
    'checks nothing under NODE_ENV=%p',
    (nodeEnv) => {
      expect(productionConfigErrors({ NODE_ENV: nodeEnv })).toEqual([]);
    },
  );

  it.each([undefined, '', '  '])(
    'reports TRUST_PROXY_HOPS when it is %p',
    (hops) => {
      const errors = productionConfigErrors({
        ...ready,
        TRUST_PROXY_HOPS: hops,
      });

      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^TRUST_PROXY_HOPS is not set: /);
    },
  );

  it.each([undefined, ''])(
    'reports JOBS_SSR_SHARED_KEY when it is %p',
    (key) => {
      const errors = productionConfigErrors({
        ...ready,
        JOBS_SSR_SHARED_KEY: key,
      });

      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^JOBS_SSR_SHARED_KEY is not set: /);
    },
  );

  it('reports a key shorter than 32 characters, without the key', () => {
    const short = 'short-key-shared-by-both';

    const errors = productionConfigErrors({
      ...ready,
      JOBS_SSR_SHARED_KEY: short,
    });

    expect(errors).toEqual([
      'JOBS_SSR_SHARED_KEY is shorter than 32 characters: use a random key of at least 32, the same on the backend and the frontend.',
    ]);
    expect(errors[0]).not.toContain(short);
    expect(
      productionConfigErrors({
        ...ready,
        JOBS_SSR_SHARED_KEY: KEY.slice(1),
      }),
    ).toHaveLength(1);
  });

  it('reports every missing setting at once', () => {
    const errors = productionConfigErrors({
      NODE_ENV: 'production',
      TRUST_PROXY_HOPS: ' ',
      JOBS_SSR_SHARED_KEY: '',
    });

    expect(errors.map((error) => error.split(':')[0])).toEqual([
      'TRUST_PROXY_HOPS is not set',
      'JOBS_SSR_SHARED_KEY is not set',
    ]);
  });
});
