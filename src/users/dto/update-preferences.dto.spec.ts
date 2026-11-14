import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePreferencesDto } from './update-preferences.dto';

const errorsFor = (body: object) =>
  validate(plainToInstance(UpdatePreferencesDto, body));

describe('UpdatePreferencesDto', () => {
  it('accepts what the app sends', async () => {
    expect(
      await errorsFor({
        tutorial: {
          currentStep: 'welcome',
          completedAt: '2026-11-13T10:00:00.000Z',
          skippedAt: null,
          profileTourCompleted: true,
          dashboardTourCompleted: false,
        },
      }),
    ).toHaveLength(0);
  });

  it.each([
    ['a step over 100 characters', { currentStep: 'x'.repeat(101) }],
    ['a step that is not a string', { currentStep: { deep: 'object' } }],
    ['a completion date that is not a date', { completedAt: 'soon' }],
    ['a skip date that is not a date', { skippedAt: 12345 }],
    ['a tour flag that is not a boolean', { profileTourCompleted: 'yes' }],
    ['a dashboard flag that is not a boolean', { dashboardTourCompleted: {} }],
  ])('rejects %s', async (_name, tutorial) => {
    expect(await errorsFor({ tutorial })).not.toHaveLength(0);
  });

  it.each(['en', 'es', 'pt', 'fr', 'de', 'it'])(
    'accepts the language %s',
    async (language) => {
      expect(await errorsFor({ language })).toHaveLength(0);
    },
  );

  it('accepts a body with no language', async () => {
    expect(await errorsFor({})).toHaveLength(0);
  });

  it.each([
    ['a language the site does not have', 'ja'],
    ['an upper-case code', 'ES'],
    ['a regional code', 'pt-BR'],
    ['a value that is not a string', 5],
  ])('rejects %s', async (_name, language) => {
    expect(await errorsFor({ language })).not.toHaveLength(0);
  });
});
