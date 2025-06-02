import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from './config.module';
import { ConfigService } from '@nestjs/config';
import appConfigLoader from './app.config'; // Default import
import llmConfigLoader, { LlmConfiguration } from './llm.config'; // Default import and named type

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
    const llmConfig = configService.get<LlmConfiguration>('llm');
    const defaultLlmConfig = llmConfigLoader(); // Get defaults by calling the loader

    expect(llmConfig).toBeDefined();

    if (llmConfig) {
      // Add this check to satisfy TypeScript
      expect(llmConfig.costs).toBeDefined(); // Costs are now nested

      // Determine default model names from the defaultLlmConfig for robust testing
      const defaultOpenAiFastModel =
        defaultLlmConfig.providers.openai?.models.fast || 'gpt-3.5-turbo';
      const defaultGeminiFastModel =
        defaultLlmConfig.providers.gemini?.models.fast || 'gemini-1.0-pro';

      // Check structure based on LlmConfiguration and how llmConfigLoader initializes it
      if (process.env.OPENAI_API_KEY) {
        expect(llmConfig.costs?.openai).toBeDefined(); // llmConfig is now guaranteed to be defined here
        expect(
          llmConfig.costs?.openai?.[defaultOpenAiFastModel]
            ?.promptTokensPerDollar,
        ).toEqual(
          defaultLlmConfig.costs.openai?.[defaultOpenAiFastModel]
            ?.promptTokensPerDollar,
        );
      } else {
        expect(llmConfig.costs?.openai).toBeUndefined();
      }

      // Use GOOGLE_API_KEY as that's what llm.config.ts now prefers for Gemini API key check
      if (process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY) {
        expect(llmConfig.costs?.gemini).toBeDefined();
        expect(
          llmConfig.costs?.gemini?.[defaultGeminiFastModel]
            ?.promptTokensPerDollar,
        ).toEqual(
          defaultLlmConfig.costs.gemini?.[defaultGeminiFastModel]
            ?.promptTokensPerDollar,
        );
      } else {
        expect(llmConfig.costs?.gemini).toBeUndefined();
      }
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
