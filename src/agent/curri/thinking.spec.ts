import { thinkingFields } from './thinking';

const SONNET = 'us.anthropic.claude-sonnet-5-5';
const HAIKU = 'us.anthropic.claude-haiku-5-5';
const OPUS = 'us.anthropic.claude-opus-5-5';

const adaptive = (effort: string) => ({
  thinking: { type: 'adaptive', display: 'summarized' },
  output_config: { effort },
});

describe('thinkingFields', () => {
  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)(
    'turns thinking on at %s with a summary',
    (level) => {
      expect(thinkingFields(SONNET, level)).toEqual(adaptive(level));
      expect(thinkingFields(HAIKU, level)).toEqual(adaptive(level));
    },
  );

  it('turns Sonnet off with between_tools and nothing else', () => {
    expect(thinkingFields(SONNET, 'off')).toEqual({
      thinking: { type: 'between_tools' },
    });
  });

  it('turns Haiku off with disabled', () => {
    expect(thinkingFields(HAIKU, 'off')).toEqual({
      thinking: { type: 'disabled' },
    });
  });

  it('uses the default level when none is sent', () => {
    expect(thinkingFields(SONNET)).toEqual(adaptive('high'));
    expect(thinkingFields(HAIKU)).toEqual(adaptive('medium'));
  });

  it('uses the default level when the model does not list the one sent', () => {
    expect(thinkingFields(SONNET, 'on')).toEqual(adaptive('high'));
    expect(thinkingFields(HAIKU, 'on')).toEqual(adaptive('medium'));
  });

  it('gives Opus its default effort when asked for off, which it cannot do', () => {
    expect(thinkingFields(OPUS, 'off')).toEqual(adaptive('high'));
  });

  it('sets the Opus effort to max', () => {
    expect(thinkingFields(OPUS, 'max')).toEqual(adaptive('max'));
  });

  it('returns nothing for a model with no thinking control', () => {
    expect(thinkingFields('zai.glm-5', 'high')).toBeUndefined();
    expect(thinkingFields('zai.glm-5')).toBeUndefined();
    expect(thinkingFields('unknown-model', 'off')).toBeUndefined();
  });
});
