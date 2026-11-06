import { generateKeyPairSync } from 'node:crypto';
import { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import type { JwksService } from '../../auth/jwks.service';
import { CustomThrottlerGuard } from './throttle.guard';

const ISSUER = 'https://curri.test/';
const AUDIENCE = 'https://api.curri.test';

const pair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

describe('CustomThrottlerGuard', () => {
  const real = pair();
  const attacker = pair();
  const signer = new JwtService();

  const getSigningKey = jest.fn();
  let storage: ThrottlerStorageService;
  let guard: CustomThrottlerGuard;

  /** A signed token; `expiresIn` is in seconds and may be negative. */
  const tokenFor = (
    sub: string,
    {
      key = real.privateKey,
      kid = 'k1',
      issuer = ISSUER,
      audience = AUDIENCE,
      expiresIn = 3600,
    } = {},
  ) =>
    signer.sign(
      { sub },
      {
        privateKey: key,
        algorithm: 'RS256',
        keyid: kid,
        issuer,
        audience,
        expiresIn,
      },
    );

  beforeEach(async () => {
    getSigningKey.mockReset();
    getSigningKey.mockImplementation((kid: string) =>
      kid === 'k1'
        ? Promise.resolve(real.publicKey)
        : Promise.reject(new Error('no such key')),
    );
    storage = new ThrottlerStorageService();
    guard = new CustomThrottlerGuard(
      { throttlers: [{ name: 'test', ttl: 60_000, limit: 1 }] },
      storage,
      new Reflector(),
      {
        getSigningKey,
        isKnownKey: (kid: string) => kid === 'k1',
      } as unknown as JwksService,
      {
        get: (name: string) =>
          name === 'AUTH0_ISSUER_URL'
            ? ISSUER
            : name === 'AUTH0_AUDIENCE'
              ? AUDIENCE
              : undefined,
      } as unknown as ConfigService,
    );
    await guard.onModuleInit();
  });

  afterEach(() => {
    storage.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  const trackerOf = (authorization: string | undefined, ip = '1.1.1.1') =>
    (
      guard as unknown as {
        getTracker(req: object): Promise<string>;
      }
    ).getTracker({ headers: { authorization }, ip });

  class Controller {
    handler() {
      return undefined;
    }
  }
  const contextFor = (authorization: string | undefined, ip: string) =>
    ({
      getHandler: () => Controller.prototype.handler,
      getClass: () => Controller,
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization }, ip }),
        getResponse: () => ({ header: jest.fn() }),
      }),
    }) as unknown as ExecutionContext;

  it('never asks for the key of an id no real fetch has seen', async () => {
    await expect(
      trackerOf(`Bearer ${tokenFor('auth0|a', { kid: 'random-forged-id' })}`),
    ).resolves.toBe('1.1.1.1');
    expect(getSigningKey).not.toHaveBeenCalled();
  });

  describe('getTracker', () => {
    it('is the user for a valid token', async () => {
      await expect(trackerOf(`Bearer ${tokenFor('auth0|a')}`)).resolves.toBe(
        'user:auth0|a',
      );
    });

    it('is the IP for a token signed with another key, whatever its kid', async () => {
      const forged = tokenFor('auth0|victim', { key: attacker.privateKey });

      await expect(trackerOf(`Bearer ${forged}`)).resolves.toBe('1.1.1.1');
    });

    it('is the IP for an expired token', async () => {
      const expired = tokenFor('auth0|a', { expiresIn: -60 });

      await expect(trackerOf(`Bearer ${expired}`)).resolves.toBe('1.1.1.1');
    });

    it.each([
      ['issuer', { issuer: 'https://evil.test/' }],
      ['audience', { audience: 'https://other.test' }],
    ])('is the IP for a token with the wrong %s', async (_name, claims) => {
      await expect(
        trackerOf(`Bearer ${tokenFor('auth0|a', claims)}`),
      ).resolves.toBe('1.1.1.1');
    });

    it('is the IP for a token whose kid is unknown', async () => {
      await expect(
        trackerOf(`Bearer ${tokenFor('auth0|a', { kid: 'other' })}`),
      ).resolves.toBe('1.1.1.1');
    });

    it.each([
      ['no header', undefined],
      ['a non-bearer scheme', 'Basic abc'],
      ['text that is not a token', 'Bearer not-a-token'],
      ['an unsigned token', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.'],
    ])('is the IP for %s', async (_name, authorization) => {
      await expect(trackerOf(authorization)).resolves.toBe('1.1.1.1');
    });

    it('is the IP, and does not throw, when the keys cannot be fetched', async () => {
      getSigningKey.mockRejectedValue(new Error('JWKS unreachable'));

      await expect(trackerOf(`Bearer ${tokenFor('auth0|a')}`)).resolves.toBe(
        '1.1.1.1',
      );
    });

    it('checks a token once, then answers from memory until it expires', async () => {
      const token = `Bearer ${tokenFor('auth0|a', { expiresIn: 60 })}`;

      await trackerOf(token);
      await trackerOf(token);
      await expect(trackerOf(token)).resolves.toBe('user:auth0|a');
      expect(getSigningKey).toHaveBeenCalledTimes(1);

      const later = Date.now() + 2 * 60_000;
      jest.spyOn(Date, 'now').mockReturnValue(later);

      await expect(trackerOf(token)).resolves.toBe('1.1.1.1');
      expect(getSigningKey).toHaveBeenCalledTimes(2);
    });

    it('remembers at most 1000 tokens, dropping the oldest first', async () => {
      const first = `Bearer ${tokenFor('auth0|0')}`;
      await trackerOf(first);
      for (let i = 1; i <= 1000; i++) {
        await trackerOf(`Bearer ${tokenFor(`auth0|${i}`)}`);
      }

      const remembered = (
        guard as unknown as { verified: Map<string, unknown> }
      ).verified;
      expect(remembered.size).toBe(1000);
      const calls = getSigningKey.mock.calls.length;

      await expect(trackerOf(first)).resolves.toBe('user:auth0|0');
      expect(getSigningKey.mock.calls.length).toBe(calls + 1);
    }, 60_000);
  });

  describe('as a guard', () => {
    it('gives two users behind one IP separate buckets', async () => {
      const a = `Bearer ${tokenFor('auth0|a')}`;
      const b = `Bearer ${tokenFor('auth0|b')}`;

      await expect(guard.canActivate(contextFor(a, '9.9.9.9'))).resolves.toBe(
        true,
      );
      await expect(
        guard.canActivate(contextFor(a, '9.9.9.9')),
      ).rejects.toBeInstanceOf(ThrottlerException);
      await expect(guard.canActivate(contextFor(b, '9.9.9.9'))).resolves.toBe(
        true,
      );
    });

    it('keeps one bucket for every request without a valid token on an IP, forged ones included', async () => {
      const forged = (sub: string) =>
        `Bearer ${tokenFor(sub, { key: attacker.privateKey })}`;

      await expect(
        guard.canActivate(contextFor(undefined, '8.8.8.8')),
      ).resolves.toBe(true);
      await expect(
        guard.canActivate(contextFor(forged('auth0|x'), '8.8.8.8')),
      ).rejects.toBeInstanceOf(ThrottlerException);
      await expect(
        guard.canActivate(contextFor(forged('auth0|y'), '8.8.8.8')),
      ).rejects.toBeInstanceOf(ThrottlerException);
      await expect(
        guard.canActivate(contextFor(undefined, '7.7.7.7')),
      ).resolves.toBe(true);
    });
  });
});
