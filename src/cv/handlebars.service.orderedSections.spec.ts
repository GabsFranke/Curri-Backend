import { HandlebarsService } from './handlebars.service';

describe('HandlebarsService - ordered_sections helper', () => {
  const service = new HandlebarsService();
  // A run as template composition writes it: one inline partial per section.
  const run =
    '{{#*inline "cv_section_summary"}}[summary]{{/inline}}' +
    '{{#*inline "cv_section_experience"}}[experience {{name}}]{{/inline}}' +
    '{{#*inline "cv_section_skills"}}[skills]{{/inline}}' +
    '{{#each (ordered_sections "summary,experience,skills")}}{{> (lookup . "partial") ..}}{{/each}}';

  it('keeps the template order without a section order', () => {
    expect(service.compile(run, { name: 'Maya' })).toBe(
      '[summary][experience Maya][skills]',
    );
    expect(service.compile(run, { name: 'Maya', section_order: [] })).toBe(
      '[summary][experience Maya][skills]',
    );
  });

  it('puts the listed sections first, in the CV order, then the rest in the template order', () => {
    expect(
      service.compile(run, { name: 'Maya', section_order: ['skills'] }),
    ).toBe('[skills][summary][experience Maya]');
    expect(
      service.compile(run, {
        name: 'Maya',
        section_order: ['skills', 'experience', 'summary'],
      }),
    ).toBe('[skills][experience Maya][summary]');
  });

  it('ignores keys of other columns, repeats and anything not a key', () => {
    expect(
      service.compile(run, {
        section_order: ['languages', 'skills', 7, 'skills', null, 'summary'],
      }),
    ).toBe('[skills][summary][experience ]');
    expect(service.compile(run, { section_order: 'skills' })).toBe(
      '[summary][experience ][skills]',
    );
  });

  it("names each run's own partials when the call passes the run's index", () => {
    const runs =
      '{{#*inline "cv_section_skills_0"}}[side skills]{{/inline}}' +
      '{{#*inline "cv_section_summary_0"}}[side summary]{{/inline}}' +
      '{{#*inline "cv_section_skills_1"}}[main skills]{{/inline}}' +
      '{{#each (ordered_sections "skills,summary" 0)}}{{> (lookup . "partial") ..}}{{/each}}|' +
      '{{#each (ordered_sections "skills" 1)}}{{> (lookup . "partial") ..}}{{/each}}';

    expect(service.compile(runs, { section_order: ['summary'] })).toBe(
      '[side summary][side skills]|[main skills]',
    );
  });

  it('reads the order from the root, inside a block that changes the context', () => {
    const nested = `{{#with about}}${run}{{/with}}`;
    expect(
      service.compile(nested, {
        about: { name: 'Maya' },
        section_order: ['experience'],
      }),
    ).toBe('[experience Maya][summary][skills]');
  });
});
