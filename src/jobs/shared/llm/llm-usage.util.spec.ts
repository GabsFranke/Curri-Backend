import { readTokenUsage, resolveModelName } from './llm-usage.util';

const TEXT = { prompt: 'p'.repeat(41), completion: 'c'.repeat(8) };

describe('readTokenUsage', () => {
  it('reads response_metadata.tokenUsage first', () => {
    const usage = readTokenUsage(
      {
        response_metadata: {
          tokenUsage: { promptTokens: 120, completionTokens: 30 },
        },
        usage_metadata: { input_tokens: 1, output_tokens: 1 },
      },
      'model-a',
      TEXT,
    );

    expect(usage).toEqual({
      promptTokens: 120,
      completionTokens: 30,
      model: 'model-a',
    });
  });

  it('falls back to usage_metadata', () => {
    const usage = readTokenUsage(
      { usage_metadata: { input_tokens: 70, output_tokens: 9 } },
      'model-b',
      TEXT,
    );

    expect(usage).toEqual({
      promptTokens: 70,
      completionTokens: 9,
      model: 'model-b',
    });
  });

  it('estimates ceil(chars / 4) when no metadata is present', () => {
    expect(readTokenUsage({ content: 'x' }, 'model-c', TEXT)).toEqual({
      promptTokens: 11,
      completionTokens: 2,
      model: 'model-c',
    });
  });

  it('treats a reported all-zero usage as absent', () => {
    const usage = readTokenUsage(
      {
        response_metadata: {
          tokenUsage: { promptTokens: 0, completionTokens: 0 },
        },
        usage_metadata: { input_tokens: 15, output_tokens: 4 },
      },
      'model-d',
      TEXT,
    );

    expect(usage.promptTokens).toBe(15);
    expect(usage.completionTokens).toBe(4);
  });

  it('ignores non-numeric and negative counts', () => {
    const usage = readTokenUsage(
      {
        response_metadata: {
          tokenUsage: { promptTokens: '120', completionTokens: -5 },
        },
      },
      'model-e',
      TEXT,
    );

    expect(usage).toEqual({
      promptTokens: 11,
      completionTokens: 2,
      model: 'model-e',
    });
  });

  it('defaults a missing half of a reported pair to zero', () => {
    const usage = readTokenUsage(
      { usage_metadata: { input_tokens: 50 } },
      'model-f',
      TEXT,
    );

    expect(usage).toEqual({
      promptTokens: 50,
      completionTokens: 0,
      model: 'model-f',
    });
  });

  it.each([null, undefined, 'text', 42])(
    'estimates for a non-object response (%p)',
    (response) => {
      expect(readTokenUsage(response, 'm', TEXT).promptTokens).toBe(11);
    },
  );
});

describe('resolveModelName', () => {
  it('prefers modelName', () => {
    expect(resolveModelName({ modelName: 'gpt-x', model: 'other' })).toBe(
      'gpt-x',
    );
  });

  it('falls back to model', () => {
    expect(resolveModelName({ model: 'gemini-y' })).toBe('gemini-y');
  });

  it('skips blank or non-string names', () => {
    expect(resolveModelName({ modelName: '  ', model: 'claude-z' })).toBe(
      'claude-z',
    );
    expect(resolveModelName({ modelName: 7 })).toBe('unknown');
  });

  it.each([null, undefined, 'gpt', {}])('returns "unknown" for %p', (model) => {
    expect(resolveModelName(model)).toBe('unknown');
  });
});
