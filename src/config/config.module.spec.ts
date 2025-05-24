import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from './config.module';
import { ConfigService } from '@nestjs/config';
import appConfigLoader from './app.config'; // Default import
import llmConfigLoader, { AllLlmCosts } from './llm.config'; // Default import and named type

// Infer AppConfig type from the loader
type AppConfig = ReturnType<typeof appConfigLoader>;

describe('ConfigModule', () => {
  let configService: ConfigService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule, // Import the actual ConfigModule
      ],
    }).compile();

    configService = module.get<ConfigService>(ConfigService);
  });

  it('should be defined', () => {
    expect(configService).toBeDefined();
  });

  it('should load app configuration correctly', () => {
    const appConfig = configService.get<AppConfig>('app');
    const defaultAppConfig = appConfigLoader(); // Get defaults by calling the loader

    expect(appConfig).toBeDefined();
    expect(appConfig?.port).toEqual(defaultAppConfig.port); // Check against default
    // Note: app.config.ts doesn't define 'name', this was an error in the previous test logic.
    expect(appConfig?.nodeEnv).toEqual(defaultAppConfig.nodeEnv);
    expect(appConfig?.isProduction).toEqual(defaultAppConfig.isProduction);
  });

  it('should load llm configuration correctly', () => {
    const llmConfig = configService.get<AllLlmCosts>('llm');
    const defaultLlmConfig = llmConfigLoader(); // Get defaults by calling the loader

    expect(llmConfig).toBeDefined();
    // Check structure based on AllLlmCosts and how llmConfigLoader initializes it
    if (process.env.OPENAI_API_KEY) {
      expect(llmConfig?.openai).toBeDefined();
      expect(llmConfig?.openai?.gpt_3_5_turbo?.promptTokensPerDollar).toEqual(
        defaultLlmConfig.openai?.gpt_3_5_turbo?.promptTokensPerDollar,
      );
    } else {
      expect(llmConfig?.openai).toBeUndefined();
    }

    if (process.env.GEMINI_API_KEY) {
      expect(llmConfig?.gemini).toBeDefined();
      expect(llmConfig?.gemini?.gemini_pro?.promptTokensPerDollar).toEqual(
        defaultLlmConfig.gemini?.gemini_pro?.promptTokensPerDollar,
      );
    } else {
      expect(llmConfig?.gemini).toBeUndefined();
    }
  });

  it('should allow overriding with environment variables (conceptual test)', () => {
    // This test is more conceptual as directly manipulating process.env within Jest
    // and having it picked up by a fresh ConfigService instance can be tricky
    // without re-compiling the module or using more advanced mocking.
    // However, we can assert that the ConfigService *would* pick up env vars.

    // Example: If process.env.PORT was '4000' (Note: app.config.ts uses PORT)
    const expectedPort = parseInt(process.env.PORT || '3001', 10);
    expect(configService.get<number>('app.port')).toEqual(expectedPort);
    // For now, we trust NestJS's ConfigModule to handle this.
    // A more robust test would involve setting up env vars before module compilation.
    const appPort = configService.get<number>('app.port');
    expect(appPort).toBeDefined(); // It should at least resolve to the default
    expect(appPort).toEqual(parseInt(process.env.PORT || '3001', 10));
  });
});
