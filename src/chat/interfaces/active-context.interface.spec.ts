import {
  ActiveContext,
  ActiveContextItem,
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_ITEMS,
  MAX_FIELD_LENGTH,
  carryJobIntoLine,
  contextFromInvoke,
  hasContextChanged,
  isActiveContextEmpty,
  mergeActiveContexts,
  mergeContexts,
  sanitizeContextItems,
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

describe('context items', () => {
  const cvItem: ActiveContextItem = {
    type: 'cv',
    label: 'Backend CV',
    cvId: CV_ID,
    cvName: 'Backend CV',
    jobTitle: 'Platform Engineer',
    companyName: 'Acme',
    jobDescription: 'Run the platform.',
    templateId: 'tpl-cv',
  };
  const lineItem: ActiveContextItem = {
    type: 'line',
    label: 'Led a team',
    cvId: CV_ID,
    cvName: 'Backend CV',
    lineText: 'Led a team',
  };
  const jobItem: ActiveContextItem = {
    type: 'job',
    label: 'Staff Engineer at Beta',
    jobTitle: 'Staff Engineer',
    companyName: 'Beta',
    jobDescription: 'Lead the platform team.',
  };

  describe('contextFromInvoke', () => {
    it('keeps the single object of older clients as it is when it is within the caps', () => {
      const single = { cvId: CV_ID, cvName: 'Backend CV', type: 'line' };
      expect(contextFromInvoke(single)).toEqual(single);
      expect(contextFromInvoke(undefined)).toBeUndefined();
    });

    it('cuts each text field of the single object to its longest length', () => {
      const context = contextFromInvoke({
        cvId: CV_ID,
        jobTitle: 't'.repeat(MAX_FIELD_LENGTH.jobTitle + 50),
        jobDescription: 'd'.repeat(MAX_FIELD_LENGTH.jobDescription + 50),
        lineText: 'l'.repeat(MAX_FIELD_LENGTH.lineText + 50),
      });
      expect(context).toEqual({
        cvId: CV_ID,
        jobTitle: 't'.repeat(MAX_FIELD_LENGTH.jobTitle),
        jobDescription: 'd'.repeat(MAX_FIELD_LENGTH.jobDescription),
        lineText: 'l'.repeat(MAX_FIELD_LENGTH.lineText),
      });
    });

    it('keeps a CV and a line of it together, the line setting the type', () => {
      expect(contextFromInvoke({ items: [cvItem, lineItem] })).toEqual({
        cvId: CV_ID,
        cvName: 'Backend CV',
        jobTitle: 'Platform Engineer',
        companyName: 'Acme',
        jobDescription: 'Run the platform.',
        templateId: 'tpl-cv',
        type: 'line',
        lineText: 'Led a team',
        items: [cvItem, lineItem],
      });
    });

    it("lets a job item win over a CV's own target job, in any order", () => {
      const context = contextFromInvoke({ items: [jobItem, cvItem] });
      expect(context).toMatchObject({
        cvId: CV_ID,
        jobTitle: 'Staff Engineer',
        companyName: 'Beta',
        jobDescription: 'Lead the platform team.',
      });
    });

    describe("a line of another CV than the CV item's", () => {
      const otherLine: ActiveContextItem = {
        type: 'line',
        cvId: 'cv-other',
        cvName: 'Other CV',
        lineText: 'Shipped it',
      };

      it("keeps the CV item's CV when the line is not the latest item", () => {
        const context = contextFromInvoke({
          items: [cvItem, otherLine, jobItem],
        });
        expect(context).toMatchObject({
          cvId: CV_ID,
          cvName: 'Backend CV',
          type: 'line',
          lineText: 'Shipped it',
        });
      });

      it("takes the line's CV when the line is the latest item", () => {
        const context = contextFromInvoke({
          items: [cvItem, jobItem, otherLine],
        });
        expect(context).toMatchObject({
          cvId: 'cv-other',
          cvName: 'Other CV',
        });
      });

      it("takes the line's CV when there is no CV item", () => {
        const context = contextFromInvoke({ items: [otherLine, jobItem] });
        expect(context).toMatchObject({
          cvId: 'cv-other',
          cvName: 'Other CV',
        });
      });
    });

    it('lets the latest item of a kind set the single fields', () => {
      const second: ActiveContextItem = {
        type: 'template',
        templateId: 'tpl-2',
        templateName: 'Second',
      };
      const context = contextFromInvoke({
        items: [{ type: 'template', templateId: 'tpl-1' }, second],
      });
      expect(context?.templateId).toBe('tpl-2');
    });

    it('sets the profile fields from a profile entry', () => {
      expect(
        contextFromInvoke({
          items: [
            {
              type: 'profile',
              section: 'Work Experience',
              entry: 'Engineer at Acme',
              canonicalId: 'item-1',
            },
          ],
        }),
      ).toMatchObject({
        type: 'profile',
        section: 'Work Experience',
        entry: 'Engineer at Acme',
        canonicalId: 'item-1',
      });
    });

    it('is no context for an empty list', () => {
      expect(contextFromInvoke({ items: [] })).toBeNull();
    });
  });

  describe('sanitizeContextItems', () => {
    it('drops unknown types, non-objects, unknown fields and empty text', () => {
      expect(
        sanitizeContextItems([
          { type: 'cv', cvId: CV_ID, status: 'ready', cvName: '  ' },
          { type: 'spaceship', label: 'x' },
          'cv',
          null,
          { type: 'job', jobTitle: 42, label: 'Job' },
        ]),
      ).toEqual([
        { type: 'cv', cvId: CV_ID },
        { type: 'job', label: 'Job' },
      ]);
    });

    it(`keeps at most ${MAX_CONTEXT_ITEMS} items`, () => {
      const many = Array.from({ length: MAX_CONTEXT_ITEMS + 5 }, (_, i) => ({
        type: 'template',
        templateId: `tpl-${i}`,
      }));
      expect(sanitizeContextItems(many)).toHaveLength(MAX_CONTEXT_ITEMS);
    });

    it('is empty for anything but a list', () => {
      expect(sanitizeContextItems({ type: 'cv' })).toEqual([]);
    });

    it('cuts each field to its longest length', () => {
      const [item] = sanitizeContextItems([
        {
          type: 'job',
          jobTitle: 't'.repeat(MAX_FIELD_LENGTH.jobTitle + 50),
          jobDescription: 'd'.repeat(MAX_FIELD_LENGTH.jobDescription + 50),
        },
      ]);
      expect(item.jobTitle).toBe('t'.repeat(MAX_FIELD_LENGTH.jobTitle));
      expect(item.jobDescription).toBe(
        'd'.repeat(MAX_FIELD_LENGTH.jobDescription),
      );
    });

    it(`keeps at most ${MAX_CONTEXT_CHARS} characters across all items`, () => {
      const jobs = ['A', 'B', 'C', 'D', 'E'].map((jobTitle) => ({
        type: 'job',
        jobTitle,
        jobDescription: 'd'.repeat(MAX_FIELD_LENGTH.jobDescription),
      }));
      // 60000 characters hold two whole jobs (20001 each) and the third's
      // title with a description 3 characters shorter; the rest are dropped
      expect(
        sanitizeContextItems(jobs).map((item) => [
          item.jobTitle,
          item.jobDescription?.length,
        ]),
      ).toEqual([
        ['A', 20000],
        ['B', 20000],
        ['C', 19997],
      ]);
    });

    it('drops the items that no longer fit at all', () => {
      const big = {
        type: 'job',
        jobDescription: 'd'.repeat(MAX_FIELD_LENGTH.jobDescription),
      };
      const fill = Array.from(
        {
          length: Math.floor(
            MAX_CONTEXT_CHARS / MAX_FIELD_LENGTH.jobDescription,
          ),
        },
        () => big,
      );
      expect(
        sanitizeContextItems([
          ...fill,
          { type: 'template', templateId: 'tpl' },
        ]),
      ).toHaveLength(fill.length);
    });
  });

  it('counts a context with only items as not empty', () => {
    expect(isActiveContextEmpty({ items: [jobItem] })).toBe(false);
    expect(isActiveContextEmpty({ items: [] })).toBe(true);
  });

  describe('hasContextChanged with items', () => {
    const withItems = (items: ActiveContextItem[]): ActiveContext =>
      contextFromInvoke({ items }) as ActiveContext;

    it('sees an added item as a change', () => {
      expect(
        hasContextChanged(withItems([cvItem]), withItems([cvItem, lineItem])),
      ).toBe(true);
    });

    it('sees the same items as unchanged, whatever order their fields were stored in', () => {
      const stored = JSON.parse(
        JSON.stringify(withItems([cvItem, lineItem]), (_key, value: unknown) =>
          value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).reverse())
            : value,
        ),
      ) as ActiveContext;
      expect(hasContextChanged(stored, withItems([cvItem, lineItem]))).toBe(
        false,
      );
    });

    it('sees a moved item as a change', () => {
      expect(
        hasContextChanged(
          withItems([jobItem, cvItem]),
          withItems([cvItem, jobItem]),
        ),
      ).toBe(true);
    });
  });

  it('merges items like the other fields', () => {
    expect(mergeContexts({ items: [cvItem] }, { cvId: 'x' }).items).toEqual([
      cvItem,
    ]);
    expect(
      mergeContexts({ items: [cvItem] }, { items: [jobItem] }).items,
    ).toEqual([jobItem]);
  });

  it("carries the session's job into a list whose line is from that CV", () => {
    const incoming = contextFromInvoke({ items: [lineItem] });
    expect(carryJobIntoLine(cvWithJob, incoming)).toMatchObject({
      type: 'line',
      lineText: 'Led a team',
      jobTitle: 'Platform Engineer',
      items: [lineItem],
    });
  });

  describe('mergeActiveContexts', () => {
    const job = (
      postingId: string,
      jobTitle = 'Engineer',
    ): ActiveContextItem => ({
      type: 'job',
      postingId,
      jobTitle,
      companyName: 'Acme',
    });
    const cv = (cvId: string): ActiveContextItem => ({
      type: 'cv',
      cvId,
      cvName: `CV ${cvId}`,
    });
    const withItems = (items: ActiveContextItem[]): ActiveContext =>
      contextFromInvoke({ items }) as ActiveContext;

    it('turns a flat previous context into items, then adds the incoming items', () => {
      const merged = mergeActiveContexts(
        { cvId: 'cv-1', cvName: 'CV cv-1', templateId: 'tpl-1' },
        withItems([job('p1')]),
      );

      expect(merged?.items).toEqual([
        {
          type: 'cv',
          label: 'CV cv-1',
          cvId: 'cv-1',
          cvName: 'CV cv-1',
          templateId: 'tpl-1',
        },
        job('p1'),
      ]);
      expect(merged).toMatchObject({
        cvId: 'cv-1',
        templateId: 'tpl-1',
        jobTitle: 'Engineer',
      });
    });

    it('turns a flat job, line and profile entry into their items', () => {
      expect(
        mergeActiveContexts(
          { jobTitle: 'Engineer', companyName: 'Acme' },
          withItems([cv('cv-1')]),
        )?.items?.map((item) => item.type),
      ).toEqual(['job', 'cv']);
      expect(
        mergeActiveContexts(
          { type: 'profile', section: 'Skills', entry: 'Node.js' },
          withItems([cv('cv-1')]),
        )?.items?.map((item) => item.type),
      ).toEqual(['profile', 'cv']);
      expect(
        mergeActiveContexts(line('Led a team'), withItems([job('p1')]))?.items,
      ).toMatchObject([
        { type: 'cv', cvId: CV_ID },
        { type: 'line', lineText: 'Led a team', cvId: CV_ID },
        { type: 'job', postingId: 'p1' },
      ]);
    });

    it('moves an incoming item the chat already has to the end', () => {
      const merged = mergeActiveContexts(
        withItems([job('p1'), cv('cv-1'), job('p2')]),
        withItems([job('p1', 'Renamed')]),
      );

      expect(merged?.items).toEqual([
        cv('cv-1'),
        job('p2'),
        job('p1', 'Renamed'),
      ]);
      expect(merged?.jobTitle).toBe('Renamed');
    });

    it('keeps the CV and the job when a follow-up repeats only the job (Tailor)', () => {
      const previous = withItems([cv('cv-1'), job('p1')]);
      const merged = mergeActiveContexts(previous, withItems([job('p1')]));

      expect(merged?.items).toEqual([cv('cv-1'), job('p1')]);
      expect(merged).toMatchObject({ cvId: 'cv-1', jobTitle: 'Engineer' });
      expect(hasContextChanged(previous, merged)).toBe(false);
    });

    it('makes a different CV the latest cvId', () => {
      const merged = mergeActiveContexts(
        withItems([cv('cv-1'), job('p1')]),
        withItems([cv('cv-2')]),
      );

      expect(merged?.items).toEqual([cv('cv-1'), job('p1'), cv('cv-2')]);
      expect(merged).toMatchObject({ cvId: 'cv-2', cvName: 'CV cv-2' });
    });

    it('matches jobs by application, url, then title and company', () => {
      const byApplication: ActiveContextItem = {
        type: 'job',
        applicationId: 'a1',
        jobTitle: 'Engineer',
      };
      const byUrl: ActiveContextItem = {
        type: 'job',
        jobPostUrl: 'https://example.com/1',
        jobTitle: 'Engineer',
      };
      const pasted: ActiveContextItem = {
        type: 'job',
        jobTitle: 'Engineer',
        companyName: 'Acme',
      };
      for (const same of [byApplication, byUrl, pasted]) {
        expect(
          mergeActiveContexts(
            withItems([same, cv('cv-1')]),
            withItems([{ ...same }]),
          )?.items,
        ).toEqual([cv('cv-1'), same]);
      }
      expect(
        mergeActiveContexts(withItems([byUrl]), withItems([pasted]))?.items,
      ).toHaveLength(2);
    });

    it('matches lines by text and CV, and profile entries by canonical id', () => {
      const lineOf = (lineText: string, cvId = 'cv-1'): ActiveContextItem => ({
        type: 'line',
        cvId,
        lineText,
      });
      const entry = (canonicalId: string): ActiveContextItem => ({
        type: 'profile',
        entry: 'Engineer',
        canonicalId,
      });

      expect(
        mergeActiveContexts(
          withItems([lineOf('A'), lineOf('A', 'cv-2'), entry('i1')]),
          withItems([lineOf('A'), entry('i2')]),
        )?.items,
      ).toEqual([lineOf('A', 'cv-2'), entry('i1'), lineOf('A'), entry('i2')]);
    });

    it(`keeps at most ${MAX_CONTEXT_ITEMS} items, dropping the oldest`, () => {
      const previous = withItems(
        Array.from({ length: MAX_CONTEXT_ITEMS }, (_, i) => job(`p${i}`)),
      );
      const merged = mergeActiveContexts(previous, withItems([job('new')]));

      expect(merged?.items).toHaveLength(MAX_CONTEXT_ITEMS);
      expect(merged?.items?.[0].postingId).toBe('p1');
      expect(merged?.items?.at(-1)?.postingId).toBe('new');
    });

    it('keeps the character budget by dropping the oldest text, not the latest item', () => {
      const big = (postingId: string): ActiveContextItem => ({
        type: 'job',
        postingId,
        jobDescription: 'd'.repeat(MAX_FIELD_LENGTH.jobDescription),
      });
      const merged = mergeActiveContexts(
        withItems([big('a'), big('b'), big('c')]),
        withItems([big('new')]),
      );

      // 60000 characters hold the latest two jobs whole; the third newest
      // keeps a shorter description and the oldest goes
      expect(merged?.items?.map((item) => item.postingId)).toEqual([
        'b',
        'c',
        'new',
      ]);
      expect(merged?.items?.[2].jobDescription).toHaveLength(
        MAX_FIELD_LENGTH.jobDescription,
      );
    });

    it('merges two contexts without items field by field', () => {
      expect(
        mergeActiveContexts(
          { cvId: 'cv-1', jobTitle: 'Engineer' },
          { templateId: 'tpl-2' },
        ),
      ).toMatchObject({
        cvId: 'cv-1',
        jobTitle: 'Engineer',
        templateId: 'tpl-2',
      });
    });

    it('is the other side when one side is missing', () => {
      const context = withItems([cv('cv-1')]);
      expect(mergeActiveContexts(null, context)).toBe(context);
      expect(mergeActiveContexts(context, undefined)).toBe(context);
    });
  });
});
