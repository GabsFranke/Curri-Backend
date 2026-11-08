import type { ConfigService } from '@nestjs/config';

const launch = jest.fn();
jest.mock('puppeteer', () => ({
  launch: (options: unknown) => launch(options) as unknown,
}));

import { SceneBakeService } from './scene-bake.service';

const serviceWith = (env: Record<string, string | undefined>) =>
  new SceneBakeService({
    get: (key: string) => env[key],
  } as unknown as ConfigService);

const launchArgs = async (service: SceneBakeService): Promise<string[]> => {
  launch.mockResolvedValue({
    on: jest.fn(),
    connected: true,
    close: jest.fn(),
  });
  await (service as unknown as { getBrowser(): Promise<unknown> }).getBrowser();
  return (launch.mock.calls[0] as [{ args: string[] }])[0].args;
};

describe('SceneBakeService Chrome arguments', () => {
  beforeEach(() => launch.mockReset());

  it('keeps the sandbox on by default', async () => {
    const args = await launchArgs(serviceWith({}));

    expect(args).not.toContain('--no-sandbox');
    expect(args).toContain('--use-angle=swiftshader');
  });

  it('keeps the sandbox on when the flag is anything but true', async () => {
    const args = await launchArgs(
      serviceWith({ SCENE_BAKE_NO_SANDBOX: 'false' }),
    );

    expect(args).not.toContain('--no-sandbox');
  });

  it('adds --no-sandbox when SCENE_BAKE_NO_SANDBOX is true', async () => {
    const args = await launchArgs(
      serviceWith({ SCENE_BAKE_NO_SANDBOX: 'true' }),
    );

    expect(args).toContain('--no-sandbox');
  });
});
