import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from './config.module';
import { ConfigService } from '@nestjs/config';
import appConfigLoader from './app.config'; // Default import
import llmConfigLoader, { LlmConfiguration } from './llm.config'; // Default import and named type

// Infer AppConfig type from the loader
type AppConfig = ReturnType<typeof appConfigLoader>;

describe('ConfigModule', () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  async function createTestModule(): Promise<TestingModule> {
    return Test.createTestingModule({
      imports: [ConfigModule],
    }).compile();
  }

  it('should be defined', async () => {
    const module = await createTestModule();
    const configService = module.get<ConfigService>(ConfigService);
    expect(configService).toBeDefined();
  });

  it('should load app configuration correctly', async () => {
    const module = await createTestModule();
    const configService = module.get<ConfigService>(ConfigService);
    const appConfig = configService.get<AppConfig>('app');
    const defaultAppConfig = appConfigLoader();

    expect(appConfig).toBeDefined();
    expect(appConfig?.port).toEqual(defaultAppConfig.port);
    expect(appConfig?.nodeEnv).toEqual(defaultAppConfig.nodeEnv);
    expect(appConfig?.isProduction).toEqual(defaultAppConfig.isProduction);
  });

  describe('LLM Configuration', () => {
    it('should load llm configuration correctly when no API keys are set', async () => {
      delete process.env.OPENAI_API_KEY;
      delete process.env.GOOGLE_API_KEY;
      delete process.env.GEMINI_API_KEY;

      const module = await createTestModule();
      const configService = module.get<ConfigService>(ConfigService);
      const llmConfig = configService.get<LlmConfiguration>('llm');

      expect(llmConfig).toBeDefined();
      expect(llmConfig?.costs.openai).toBeUndefined();
      expect(llmConfig?.costs.gemini).toBeUndefined();
      expect(llmConfig?.providers.openai).toBeUndefined();
      expect(llmConfig?.providers.gemini).toBeUndefined();
    });

    it('should load OpenAI config when OPENAI_API_KEY is set', async () => {
      process.env.OPENAI_API_KEY = 'test-key';
      delete process.env.GOOGLE_API_KEY;
      delete process.env.GEMINI_API_KEY;

      const module = await createTestModule();
      const configService = module.get<ConfigService>(ConfigService);
      const llmConfig = configService.get<LlmConfiguration>('llm');
      const defaultLlmConfig = llmConfigLoader();

      expect(llmConfig?.providers.openai).toBeDefined();
      expect(llmConfig?.providers.openai?.apiKey).toBe('test-key');
      expect(llmConfig?.costs.openai).toBeDefined();
      const defaultOpenAiFastModel =
        defaultLlmConfig.providers.openai?.models.fast || 'gpt-3.5-turbo';
      expect(
        llmConfig?.costs.openai?.[defaultOpenAiFastModel]
          ?.promptTokensPerDollar,
      ).toBeDefined();
    });

    it('should load Gemini config when GOOGLE_API_KEY is set', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';
      delete process.env.OPENAI_API_KEY;

      const module = await createTestModule();
      const configService = module.get<ConfigService>(ConfigService);
      const llmConfig = configService.get<LlmConfiguration>('llm');
      const defaultLlmConfig = llmConfigLoader();

      expect(llmConfig?.providers.gemini).toBeDefined();
      expect(llmConfig?.providers.gemini?.apiKey).toBe('test-key');
      expect(llmConfig?.costs.gemini).toBeDefined();
      const defaultGeminiFastModel =
        defaultLlmConfig.providers.gemini?.models.fast || 'gemini-1.0-pro';
      expect(
        llmConfig?.costs.gemini?.[defaultGeminiFastModel]
          ?.promptTokensPerDollar,
      ).toBeDefined();
    });
  });

  it('should allow overriding app port with environment variables', async () => {
    const newPort = '4000';
    process.env.PORT = newPort;

    const module = await createTestModule();
    const configService = module.get<ConfigService>(ConfigService);

    const appPort = configService.get<number>('app.port');
    expect(appPort).toBe(parseInt(newPort, 10));
  });
});
