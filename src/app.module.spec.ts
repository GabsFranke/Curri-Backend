import { Test } from '@nestjs/testing';
import { ModulesContainer } from '@nestjs/core';
import { AppModule } from './app.module';
import { CustomThrottlerGuard } from './common/guards/throttle.guard';

// The global throttle guard gets its dependencies from the whole app, and a
// circular import that leaves one undefined passes every hand-built spec and
// only fails at boot. This builds the real AppModule, in its real import
// order. compile() runs no startup hooks, so it connects to nothing.
describe('AppModule', () => {
  it('resolves every provider, the global throttle guard included', async () => {
    // Settings the app's providers refuse to start without. CI has no .env,
    // so these are set here and the file is not read.
    process.env.DATABASE_URL ??= 'postgresql://unused@localhost:1/unused';
    process.env.LEMON_SQUEEZY_API_KEY ??= 'unused';
    process.env.LEMON_SQUEEZY_SIGNING_SECRET ??= 'unused';
    process.env.LEMON_SQUEEZY_STORE_ID ??= 'unused';
    process.env.LEMON_SQUEEZY_ONETIME_VARIANTS ??= '1:100:1';
    process.env.LEMON_SQUEEZY_SUBSCRIPTION_VARIANTS ??= '2:basic:100:10:1:1';
    process.env.AUTH0_ISSUER_URL ??= 'https://unused.test/';
    process.env.AUTH0_AUDIENCE ??= 'https://api.unused.test';
    process.env.AUTH0_M2M_DOMAIN ??= 'unused.test';
    process.env.AUTH0_M2M_CLIENT_ID ??= 'unused';
    process.env.AUTH0_M2M_CLIENT_SECRET ??= 'unused';

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    // APP_GUARD providers get unique tokens, so look for the instance itself
    const guard = [...module.get(ModulesContainer).values()]
      .flatMap((nestModule) => [...nestModule.providers.values()])
      .find((wrapper) => wrapper.instance instanceof CustomThrottlerGuard);
    expect(guard).toBeDefined();
    await module.close();
  }, 120_000);
});
