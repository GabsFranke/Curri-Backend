import {
  ActiveContext,
  carryJobIntoLine,
  hasContextChanged,
  isActiveContextEmpty,
  mergeContexts,
} from './active-context.interface';

const CV_ID = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';

const cvWithJob: ActiveContext = {
  cvId: CV_ID,
  cvName: 'Backend CV',
  jobTitle: 'Platform Engineer',
  companyName: 'Acme',
  jobDescription: 'Run the platform.',
  jobPostUrl: 'https://example.com/job',
};

const line = (lineText: string): ActiveContext => ({
  type: 'line',
  cvId: CV_ID,
  cvName: 'Backend CV',
  lineText,
});

describe('active context', () => {
  describe('hasContextChanged', () => {
    it('sees a different selected line on the same CV as a change', () => {
      expect(hasContextChanged(line('Led a team'), line('Cut costs'))).toBe(
        true,
      );
    });

    it('sees the same selected line as unchanged', () => {
      expect(hasContextChanged(line('Led a team'), line('Led a team'))).toBe(
        false,
      );
    });

    it('sees a move from the whole CV to one of its lines as a change', () => {
      expect(hasContextChanged({ cvId: CV_ID }, line('Led a team'))).toBe(true);
    });

    it('treats a missing type and a null type as the same', () => {
      expect(
        hasContextChanged({ cvId: CV_ID }, { cvId: CV_ID, type: null }),
      ).toBe(false);
    });
  });

  it('counts a context with only a line as not empty', () => {
    expect(isActiveContextEmpty({ lineText: 'Led a team' })).toBe(false);
  });

  it('merges type and lineText like the other fields', () => {
    expect(
      mergeContexts(line('Led a team'), { lineText: 'Cut costs' }),
    ).toMatchObject({
      type: 'line',
      lineText: 'Cut costs',
    });
  });

  describe('carryJobIntoLine', () => {
    it('keeps the job of the session for a line from the same CV', () => {
      expect(carryJobIntoLine(cvWithJob, line('Led a team'))).toEqual({
        type: 'line',
        cvId: CV_ID,
        cvName: 'Backend CV',
        lineText: 'Led a team',
        jobTitle: 'Platform Engineer',
        companyName: 'Acme',
        jobDescription: 'Run the platform.',
        jobPostUrl: 'https://example.com/job',
      });
    });

    it('leaves a line from another CV as it is', () => {
      const other = { ...line('Led a team'), cvId: 'another-cv' };
      expect(carryJobIntoLine(cvWithJob, other)).toBe(other);
    });

    it('leaves contexts that are not lines as they are', () => {
      const cv = { cvId: CV_ID };
      expect(carryJobIntoLine(cvWithJob, cv)).toBe(cv);
    });

    it('returns the incoming line when the session had no context', () => {
      const incoming = line('Led a team');
      expect(carryJobIntoLine(null, incoming)).toBe(incoming);
    });
  });
});

describe('active context for profile entries', () => {
  const entry = (label: string, canonicalId = 'item-1'): ActiveContext => ({
    type: 'profile',
    section: 'Work Experience',
    entry: label,
    canonicalId,
  });

  it('counts a profile entry as context', () => {
    expect(isActiveContextEmpty(entry('Engineer at Acme'))).toBe(false);
  });

  it('sees another profile entry as a change', () => {
    expect(
      hasContextChanged(
        entry('Engineer at Acme'),
        entry('Lead at Beta', 'item-2'),
      ),
    ).toBe(true);
  });

  it('sees the same profile entry as unchanged', () => {
    expect(
      hasContextChanged(entry('Engineer at Acme'), entry('Engineer at Acme')),
    ).toBe(false);
  });

  it('merges the profile fields like the other fields', () => {
    expect(
      mergeContexts(entry('Engineer at Acme'), { entry: 'Lead at Beta' }),
    ).toMatchObject({
      section: 'Work Experience',
      entry: 'Lead at Beta',
      canonicalId: 'item-1',
    });
  });
});
