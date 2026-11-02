import { buildContextDescription } from './context-description.util';

describe('buildContextDescription', () => {
  it('says when there is no context', () => {
    expect(buildContextDescription({})).toBe('No context provided');
  });

  it('names a selected CV line with its CV', () => {
    expect(
      buildContextDescription({
        type: 'line',
        cvId: 'cv-1',
        cvName: 'Backend CV',
        lineText: 'Led a team of four',
      }),
    ).toBe('CV: Backend CV (ID: cv-1)\nSelected CV line: "Led a team of four"');
  });

  it('names a profile entry with its section and canonical_id', () => {
    expect(
      buildContextDescription({
        type: 'profile',
        section: 'Work Experience',
        entry: 'Platform Engineer at Acme',
        canonicalId: 'item-7',
      }),
    ).toBe(
      'Profile entry: Platform Engineer at Acme (Work Experience)\nProfile item canonical_id: item-7',
    );
  });

  it('names the whole profile when it has no section or id', () => {
    expect(
      buildContextDescription({ type: 'profile', entry: 'Your profile' }),
    ).toBe('Profile entry: Your profile');
  });

  it('ignores entry fields on other context types', () => {
    expect(buildContextDescription({ type: 'cv', entry: 'Stray' })).toBe(
      'No context provided',
    );
  });

  describe('with a list of items', () => {
    it('names each item, numbered, with its details under it', () => {
      expect(
        buildContextDescription({
          cvId: 'cv-1',
          items: [
            {
              type: 'cv',
              cvId: 'cv-1',
              cvName: 'Backend CV',
              templateId: 'tpl-1',
              jobTitle: 'Platform Engineer',
            },
            {
              type: 'line',
              cvId: 'cv-1',
              cvName: 'Backend CV',
              lineText: 'Led a team of four',
            },
            {
              type: 'job',
              label: 'Staff Engineer at Beta',
              jobTitle: 'Staff Engineer',
              companyName: 'Beta',
              jobDescription: 'Lead the platform team.',
              jobPostUrl: 'https://example.com/job',
            },
            { type: 'template', templateId: 'tpl-2', templateName: 'Modern' },
            {
              type: 'profile',
              section: 'Work Experience',
              entry: 'Engineer at Acme',
              canonicalId: 'item-7',
            },
          ],
        }),
      ).toBe(
        [
          'Context items (5):',
          '1. CV: Backend CV (ID: cv-1)',
          '   Template ID: tpl-1',
          '   Job Title: Platform Engineer',
          '2. Selected CV line from Backend CV (ID: cv-1): "Led a team of four"',
          '3. Job: Staff Engineer at Beta',
          '   Job Title: Staff Engineer',
          '   Company: Beta',
          '   Job Description: Lead the platform team.',
          '   Job Post URL: https://example.com/job',
          '4. Template: Modern (ID: tpl-2)',
          '5. Profile entry: Engineer at Acme (Work Experience)',
          '   Profile item canonical_id: item-7',
        ].join('\n'),
      );
    });

    it('names the posting and application ids of jobs without a description', () => {
      expect(
        buildContextDescription({
          items: [
            {
              type: 'job',
              label: 'Backend Engineer at ClanX',
              postingId: 'posting-1',
              unknownField: 'dropped',
            },
            { type: 'job', label: 'Data at Acme', applicationId: 'app-1' },
          ],
        }),
      ).toBe(
        [
          'Context items (2):',
          '1. Job: Backend Engineer at ClanX',
          '   Job posting_id: posting-1',
          '2. Job: Data at Acme',
          '   Application id: app-1',
        ].join('\n'),
      );
    });

    it('adds the job the session carried over when no item names one', () => {
      expect(
        buildContextDescription({
          type: 'line',
          lineText: 'Led a team',
          jobTitle: 'Platform Engineer',
          companyName: 'Acme',
          items: [{ type: 'line', lineText: 'Led a team' }],
        }),
      ).toBe(
        [
          'Context items (1):',
          '1. Selected CV line: "Led a team"',
          'Job Title: Platform Engineer',
          'Company: Acme',
        ].join('\n'),
      );
    });

    it("indents a multi-line value's lines so they can't read as items", () => {
      expect(
        buildContextDescription({
          items: [
            {
              type: 'job',
              label: 'Staff Engineer at Beta',
              jobDescription: 'Requirements:\n1. Go\r\n2. Kubernetes',
            },
            { type: 'line', lineText: 'Led a team\n1. of four' },
          ],
        }),
      ).toBe(
        [
          'Context items (2):',
          '1. Job: Staff Engineer at Beta',
          '   Job Description: Requirements:',
          '      1. Go',
          '      2. Kubernetes',
          '2. Selected CV line: "Led a team',
          '   1. of four"',
        ].join('\n'),
      );
    });

    it('indents the lines of a carried-over job description', () => {
      expect(
        buildContextDescription({
          jobDescription: 'Requirements:\n1. Go',
          items: [{ type: 'line', lineText: 'Led a team' }],
        }),
      ).toBe(
        [
          'Context items (1):',
          '1. Selected CV line: "Led a team"',
          'Job Description: Requirements:',
          '   1. Go',
        ].join('\n'),
      );
    });

    it('falls back to the single fields when the list has no usable item', () => {
      expect(
        buildContextDescription({
          cvId: 'cv-1',
          items: [{ type: 'unknown' }],
        }),
      ).toBe('CV: cv-1');
    });
  });
});
