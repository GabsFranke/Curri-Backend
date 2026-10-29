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
});
