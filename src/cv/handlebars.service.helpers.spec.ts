import { HandlebarsService } from './handlebars.service';

describe('HandlebarsService - formatDate and ifHasTechnicalSkills helpers', () => {
  const service = new HandlebarsService();
  const format = (value: unknown, end?: unknown) =>
    service.compile('{{formatDate value end}}', { value, end });

  describe('formatDate with one date', () => {
    it.each([
      ['2023', '2023'],
      ['2023-06', 'June 2023'],
      ['2021-03-01', 'March 2021'],
      ['2021-12-31', 'December 2021'],
      ['present', 'Present'],
      ['Present', 'Present'],
      ['PRESENT', 'Present'],
      ['', ''],
      ['not a date', 'not a date'],
    ])('formats %j as %j', (value, expected) => {
      expect(format(value)).toBe(expected);
    });

    it('gives an empty string for a missing or non-string value', () => {
      expect(format(undefined)).toBe('');
      expect(format(null)).toBe('');
      expect(format(2023)).toBe('');
    });

    it('works with a single argument, where Handlebars passes only the options', () => {
      expect(
        service.compile('{{formatDate value}}', { value: '2023-06' }),
      ).toBe('June 2023');
    });
  });

  describe('formatDate with two dates', () => {
    it.each([
      ['2020-01', 'present', 'January 2020 - Present'],
      ['2020-01', 'Present', 'January 2020 - Present'],
      ['2020-01', '2021-03', 'January 2020 - March 2021'],
      ['2020', '2022', '2020 - 2022'],
      ['2020-01', 'not a date', 'January 2020 - not a date'],
    ])('formats %j to %j as %j', (start, end, expected) => {
      expect(format(start, end)).toBe(expected);
    });

    it('prints only the start when the end is empty or missing', () => {
      expect(format('2020-01', '')).toBe('January 2020');
      expect(format('2020-01', undefined)).toBe('January 2020');
    });

    it('prints nothing when the start is empty, even with an end', () => {
      expect(format('', '2021-03')).toBe('');
    });

    it('uses a plain hyphen between the dates', () => {
      expect(format('2020-01', '2021-03')).toContain(' - ');
    });
  });

  describe('formatDate in another timezone', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    // America/New_York is west of UTC (UTC midnight is the evening before) and
    // Pacific/Auckland is east of it, so the two cover both directions.
    it.each([
      'America/New_York',
      'America/Argentina/Buenos_Aires',
      'Pacific/Auckland',
    ])('gives the same months and years in %s', (zone) => {
      // Jest gives a test a copy of process.env, so setting TZ changes nothing
      // and the machine's own zone stays in effect. A call with no timeZone
      // option reads the machine's zone, so this stands in for it.
      const real = Date.prototype.toLocaleDateString;
      jest
        .spyOn(Date.prototype, 'toLocaleDateString')
        .mockImplementation(function (
          this: Date,
          locales?: Intl.LocalesArgument,
          options?: Intl.DateTimeFormatOptions,
        ) {
          return real.call(this, locales, { timeZone: zone, ...options });
        });
      // Prove the zone is really in effect: without a timeZone option, the
      // first of March at UTC midnight is still February west of UTC.
      const local = new Date('2021-03-01').toLocaleDateString('en-US', {
        month: 'long',
      });
      if (zone !== 'Pacific/Auckland') {
        expect(local).toBe('February');
      }

      expect(format('2021-03-01')).toBe('March 2021');
      expect(format('2021-03')).toBe('March 2021');
      expect(format('2023')).toBe('2023');
      expect(format('2020-01-01', '2021-01-01')).toBe(
        'January 2020 - January 2021',
      );
    });
  });

  describe('ifHasTechnicalSkills', () => {
    const tpl =
      '{{#ifHasTechnicalSkills skills}}tech{{else}}none{{/ifHasTechnicalSkills}}';
    const run = (skills: unknown) => service.compile(tpl, { skills });

    it('is true for a category that is not soft skills and has skills', () => {
      expect(
        run([{ category_name: 'Languages', skill_list: ['TypeScript'] }]),
      ).toBe('tech');
    });

    it('is false for soft skills only, empty lists, or no array', () => {
      expect(
        run([{ category_name: 'Soft Skills', skill_list: ['Teamwork'] }]),
      ).toBe('none');
      expect(run([{ category_name: 'Languages', skill_list: [] }])).toBe(
        'none',
      );
      expect(run(undefined)).toBe('none');
      expect(run('x')).toBe('none');
    });

    it('does not throw for a category with no name', () => {
      expect(() => run([{ skill_list: ['TypeScript'] }])).not.toThrow();
      expect(run([{ skill_list: ['TypeScript'] }])).toBe('none');
      expect(run([{ category_name: null, skill_list: ['x'] }])).toBe('none');
    });

    it('does not throw for a category with no skill_list array', () => {
      expect(run([{ category_name: 'Languages' }])).toBe('none');
      expect(run([{ category_name: 'Languages', skill_list: 'x' }])).toBe(
        'none',
      );
    });

    it('skips a bad category and finds a good one after it', () => {
      expect(
        run([
          null,
          { skill_list: ['x'] },
          { category_name: 'Tools', skill_list: ['Git'] },
        ]),
      ).toBe('tech');
    });
  });
});

describe('HandlebarsService - the CV language', () => {
  const service = new HandlebarsService();
  const withLanguage = (
    template: string,
    language: unknown,
    data: Record<string, unknown> = {},
  ) => service.compile(template, { ...data, cv_language: language });
  const dates = (language: unknown, start: string, end?: string) =>
    withLanguage('{{formatDate start end}}', language, { start, end });

  describe('formatDate', () => {
    it.each([[null], [undefined], ['en'], ['xx'], [42]])(
      'keeps the English output for the language %p',
      (language) => {
        expect(dates(language, '2023-06')).toBe('June 2023');
        expect(dates(language, '2023')).toBe('2023');
        expect(dates(language, '2020-01', 'present')).toBe(
          'January 2020 - Present',
        );
      },
    );

    it.each([
      ['es', 'junio de 2023'],
      ['de', 'Juni 2023'],
      ['fr', 'juin 2023'],
      ['pt', 'junho de 2023'],
      ['it', 'giugno 2023'],
    ])('prints a month in %s', (language, expected) => {
      expect(dates(language, '2023-06')).toBe(expected);
    });

    it('prints a year alone as the year', () => {
      expect(dates('es', '2023')).toBe('2023');
    });

    it('leaves an unparseable string as it is', () => {
      expect(dates('es', 'not a date')).toBe('not a date');
    });

    it.each([
      ['es', 'Actualidad'],
      ['pt', 'Atual'],
      ['fr', "Aujourd'hui"],
      ['de', 'Heute'],
      ['it', 'Oggi'],
      ['en', 'Present'],
    ])('prints present in %s as %s, whatever its case', (language, word) => {
      expect(dates(language, 'present')).toBe(word);
      expect(dates(language, 'PRESENT')).toBe(word);
    });

    it('prints a range in the language with a plain hyphen', () => {
      expect(dates('es', '2020-01', 'present')).toBe(
        'enero de 2020 - Actualidad',
      );
      expect(dates('de', '2020-01', '2021-03')).toBe('Januar 2020 - März 2021');
    });

    it('reads the language inside a loop, from the root of the data', () => {
      expect(
        withLanguage('{{#each jobs}}{{formatDate start}}{{/each}}', 'es', {
          jobs: [{ start: '2023-06' }],
        }),
      ).toBe('junio de 2023');
    });
  });

  describe('cvText', () => {
    it.each([
      ['es', 'a', 'Actualidad', 'Contacto'],
      ['pt', 'a', 'Atual', 'Contato'],
      ['fr', 'à', "Aujourd'hui", 'Contact'],
      ['de', 'bis', 'Heute', 'Kontakt'],
      ['it', 'a', 'Oggi', 'Contatti'],
      ['en', 'to', 'Present', 'Contact'],
      [null, 'to', 'Present', 'Contact'],
      ['xx', 'to', 'Present', 'Contact'],
    ])('prints the words in %p', (language, to, present, contact) => {
      expect(withLanguage('{{cvText "to"}}', language)).toBe(to);
      expect(withLanguage('{{cvText "present"}}', language)).toBe(present);
      expect(withLanguage('{{cvText "contact"}}', language)).toBe(contact);
    });

    it('prints nothing for a key it does not have', () => {
      expect(withLanguage('[{{cvText "nope"}}]', 'es')).toBe('[]');
      expect(withLanguage('[{{cvText "constructor"}}]', 'es')).toBe('[]');
    });
  });
});
