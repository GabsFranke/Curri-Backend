import { JwksService } from './jwks.service';

describe('JwksService.isKnownKey', () => {
  const build = (client: object) => {
    const service = new JwksService(
      { get: () => 'https://issuer.test/' } as never,
      { warn: jest.fn(), error: jest.fn() } as never,
    );
    (service as unknown as { client: object }).client = client;
    return service;
  };

  it('knows the ids the JWKS returned at startup', async () => {
    const service = build({ getKeys: () => Promise.resolve([{ kid: 'a' }]) });

    expect(service.isKnownKey('a')).toBe(false);
    await service.onModuleInit();

    expect(service.isKnownKey('a')).toBe(true);
    expect(service.isKnownKey('b')).toBe(false);
  });

  it('learns a rotated key from a successful fetch, and not from a failed one', async () => {
    const getSigningKey = jest.fn((kid: string) =>
      kid === 'rotated'
        ? Promise.resolve({ getPublicKey: () => 'pem' })
        : Promise.reject(new Error('no such key')),
    );
    const service = build({ getSigningKey });

    await expect(service.getSigningKey('forged')).rejects.toThrow();
    expect(service.isKnownKey('forged')).toBe(false);

    await expect(service.getSigningKey('rotated')).resolves.toBe('pem');
    expect(service.isKnownKey('rotated')).toBe(true);
  });
});
