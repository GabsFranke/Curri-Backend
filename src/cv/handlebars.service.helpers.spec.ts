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
