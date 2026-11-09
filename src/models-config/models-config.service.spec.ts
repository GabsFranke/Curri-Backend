import { ConfigService } from '@nestjs/config';
import { ModelsConfigService } from './models-config.service';
import type { LlmConfiguration } from './llm.config';

function serviceWith(llm: unknown): ModelsConfigService {
  const config = { get: jest.fn().mockReturnValue(llm) };
  return new ModelsConfigService(config as unknown as ConfigService);
}

const claudeProviders = {
  availableProviders: ['bedrock', 'anthropic'],
  providers: {
    bedrock: {
      models: {
        fast: 'us.anthropic.claude-haiku-5-5',
        quality: 'us.anthropic.claude-sonnet-5-5',
        best: 'us.anthropic.claude-opus-5-5',
      },
    },
    anthropic: {
      apiKey: 'key',
      models: {
        fast: 'claude-haiku-5-5',
        quality: 'claude-sonnet-5-5',
        best: 'claude-opus-5-5',
      },
    },
  },
} as unknown as LlmConfiguration;

const glmProvider = {
  availableProviders: ['zai'],
  providers: {
    zai: {
      apiKey: 'key',
      baseURL: 'https://example.test',
      models: { fast: 'GLM-4.7-Flash', quality: 'GLM-5.1' },
    },
  },
} as unknown as LlmConfiguration;

describe('ModelsConfigService', () => {
  it('returns nothing when no LLM config is loaded', () => {
    expect(serviceWith(undefined).getAvailableModels()).toEqual([]);
  });

  it('emits fast, quality and best entries for the Claude providers', () => {
    const models = serviceWith(claudeProviders).getAvailableModels();

    expect(models.map((m) => [m.provider, m.category, m.id])).toEqual([
      ['bedrock', 'fast', 'us.anthropic.claude-haiku-5-5'],
      ['bedrock', 'quality', 'us.anthropic.claude-sonnet-5-5'],
      ['bedrock', 'best', 'us.anthropic.claude-opus-5-5'],
      ['anthropic', 'fast', 'claude-haiku-5-5'],
      ['anthropic', 'quality', 'claude-sonnet-5-5'],
      ['anthropic', 'best', 'claude-opus-5-5'],
    ]);
  });

  it('gives the best entry its metadata and no Off thinking level', () => {
    const best = serviceWith(claudeProviders)
      .getAvailableModels()
      .find((m) => m.provider === 'bedrock' && m.category === 'best');

    expect(best).toMatchObject({
      name: 'Claude Opus',
      providerName: 'AWS Bedrock',
      maxContextLength: 200000,
      supportsMedia: true,
      thinking: {
        levels: ['low', 'medium', 'high', 'xhigh', 'max'],
        default: 'high',
      },
    });
  });

  it('emits no best entry for a provider without a best model', () => {
    const models = serviceWith(glmProvider).getAvailableModels();

    expect(models.map((m) => m.category)).toEqual(['fast', 'quality']);
  });

  it('no longer sends the removed descriptive fields', () => {
    const models = serviceWith(claudeProviders).getAvailableModels();

    for (const model of models) {
      expect(model).not.toHaveProperty('description');
      expect(model).not.toHaveProperty('costLabel');
      expect(model).not.toHaveProperty('isRecommended');
      expect(model).not.toHaveProperty('useFor');
    }
  });

  it('names an env-overridden model without metadata from its id', () => {
    const llm = {
      availableProviders: ['anthropic'],
      providers: {
        anthropic: {
          models: {
            fast: 'claude-haiku-5-5',
            quality: 'claude-sonnet-5-5',
            best: 'claude-opus-9',
          },
        },
      },
    } as unknown as LlmConfiguration;

    const best = serviceWith(llm)
      .getAvailableModels()
      .find((m) => m.category === 'best');

    expect(best).toMatchObject({
      id: 'claude-opus-9',
      name: 'Claude Opus 9',
      maxContextLength: 200000,
      supportsMedia: true,
    });
  });
});
