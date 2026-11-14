import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AppUser } from '@prisma/client';
import type { LoggerService } from '../logger/logger.service';
import type { UsersService } from '../users/users.service';
import type { JwksService } from './jwks.service';
import { JwtStrategy } from './jwt.strategy';

const NAMESPACE = 'https://api.example.test';

function setup() {
  const config: Record<string, string> = {
    AUTH0_ISSUER_URL: 'https://issuer.example.test/',
    AUTH0_AUDIENCE: 'https://api.example.test',
    AUTH0_API_NAMESPACE: NAMESPACE,
  };
  const usersService = {
    findOrCreate: jest.fn().mockResolvedValue({ auth0_user_id: 'auth0|1' }),
  };
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const strategy = new JwtStrategy(
    { get: (key: string) => config[key] } as unknown as ConfigService,
    usersService as unknown as UsersService,
    {} as JwksService,
    logger as unknown as LoggerService,
  );
  return { strategy, usersService, logger };
}

describe('JwtStrategy.validate', () => {
  const email = 'someone@example.com';

  it('passes a verified email to findOrCreate when the claim is exactly true', async () => {
    const { strategy, usersService } = setup();

    await strategy.validate({
      sub: 'auth0|1',
      [`${NAMESPACE}/email`]: email,
      [`${NAMESPACE}/email_verified`]: true,
    });

    expect(usersService.findOrCreate).toHaveBeenCalledWith(
      'auth0|1',
      email,
      true,
    );
  });

  it.each([
    ['false', false],
    ['missing', undefined],
    ['the string "true"', 'true'],
    ['1', 1],
  ])(
    'passes an unverified email when the claim is %s',
    async (_name, value) => {
      const { strategy, usersService } = setup();

      await strategy.validate({
        sub: 'auth0|1',
        [`${NAMESPACE}/email`]: email,
        [`${NAMESPACE}/email_verified`]: value,
      });

      expect(usersService.findOrCreate).toHaveBeenCalledWith(
        'auth0|1',
        email,
        false,
      );
    },
  );

  it('lets the 401 of an unverified takeover reach the caller', async () => {
    const { strategy, usersService } = setup();
    usersService.findOrCreate.mockRejectedValue(
      new UnauthorizedException('Verify your email address'),
    );

    await expect(
      strategy.validate({
        sub: 'auth0|2',
        [`${NAMESPACE}/email`]: email,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('answers a token without the email claim with a fixed 401 and logs no payload', async () => {
    const { strategy, logger } = setup();

    await expect(
      strategy.validate({ sub: 'auth0|1', secret: 'do-not-log' }),
    ).rejects.toThrow('User email not found in token.');

    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('do-not-log');
  });

  it('returns the user findOrCreate resolved', async () => {
    const { strategy, usersService } = setup();
    const user = { auth0_user_id: 'auth0|1' } as AppUser;
    usersService.findOrCreate.mockResolvedValue(user);

    await expect(
      strategy.validate({ sub: 'auth0|1', [`${NAMESPACE}/email`]: email }),
    ).resolves.toBe(user);
  });
});
