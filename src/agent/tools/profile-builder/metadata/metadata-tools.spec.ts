import { z } from 'zod';
import { BulkAddSectionMetadataTool } from './bulk-add-section-metadata.tool';
import { BulkAddAboutMeMetadataTool } from './bulk-add-about-me-metadata.tool';
import { BulkUpdateAboutMeMetadataTool } from './bulk-update-about-me-metadata.tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { sendExtractedFactsTool } from '../../../hierarchical/tools/fact-extractor/send-extracted-facts.tool';

describe('metadata tools with typed facts', () => {
  const createDraftVersion = jest.fn(
    (options: { data: unknown; canonicalId: string }) =>
      Promise.resolve({
        id: 'draft-1',
        canonical_id: options.canonicalId,
        version: 2,
        data: options.data,
      }),
  );

  const profileVersionService = {
    createDraftVersion,
    getProfileWithDrafts: jest.fn().mockResolvedValue({
      drafts: [],
      active: [
        {
          canonical_id: 'experience-1',
          data: {
            job_title: 'Developer',
            highlights: ['Cut deploy time by 60%', 'Mentored 3 engineers'],
            metadata: { skills: ['Go'], team_size: '5' },
          },
        },
      ],
    }),
    getSingleItemSection: jest.fn().mockResolvedValue({
      name: 'Ada',
      metadata: { languages: [{ English: 'Native' }] },
    }),
  } as unknown as ProfileVersionService;

  beforeEach(() => {
    createDraftVersion.mockClear();
  });

  it('writes evidence per highlight next to the existing keys', async () => {
    const tool = new BulkAddSectionMetadataTool(
      profileVersionService,
      'user-1',
    );
    const evidence = [
      { highlight: 0, skills: ['DevOps'], metric: '60% faster deploys' },
      { highlight: 1, skills: ['Mentoring'] },
    ];

    const output = JSON.parse(
      (await tool.invoke({
        sectionType: 'experience',
        canonicalId: 'experience-1',
        metadata: { technologies: ['Docker'], evidence },
      })) as string,
    ) as { summary: string; uiAction: { type: string } };

    expect(createDraftVersion).toHaveBeenCalledTimes(1);
    const { data } = createDraftVersion.mock.calls[0][0] as {
      data: { metadata: Record<string, unknown> };
    };
    expect(data.metadata).toEqual({
      skills: ['Go'],
      team_size: '5',
      technologies: ['Docker'],
      evidence,
    });
    expect(output.summary).toContain('experience item as draft');
    expect(output.uiAction.type).toBe('PROFILE_ITEMS_STAGED');
  });

  it('rejects metadata with wrong types before writing', async () => {
    const tool = new BulkAddSectionMetadataTool(
      profileVersionService,
      'user-1',
    );

    await expect(
      tool.invoke({
        sectionType: 'experience',
        canonicalId: 'experience-1',
        metadata: { evidence: [{ highlight: 'first', skills: 'DevOps' }] },
      }),
    ).rejects.toThrow();
    expect(createDraftVersion).not.toHaveBeenCalled();
  });

  it('describes About Me facts as plain keys, with no details list', () => {
    for (const tool of [
      new BulkAddAboutMeMetadataTool(profileVersionService, 'user-1'),
      new BulkUpdateAboutMeMetadataTool(profileVersionService, 'user-1'),
    ]) {
      const metadata = (tool.schema as z.AnyZodObject).shape
        .metadata as z.AnyZodObject;
      expect(metadata.shape).not.toHaveProperty('details');
      expect(metadata.description).toContain('"Work authorization"');
      expect(metadata.description).not.toContain('"details"');
    }
  });

  const writtenMetadata = () =>
    (
      createDraftVersion.mock.calls[0][0] as {
        data: { metadata: Record<string, unknown> };
      }
    ).data.metadata;

  it('writes a details list sent to About Me as plain keys', async () => {
    const tool = new BulkUpdateAboutMeMetadataTool(
      profileVersionService,
      'user-1',
    );

    await tool.invoke({
      metadata: {
        details: [
          { key: 'Work authorization', value: 'EU citizen' },
          { key: 'Notice period', value: '' },
        ],
      },
    });

    expect(writtenMetadata()).toEqual({
      languages: [{ English: 'Native' }],
      'Work authorization': 'EU citizen',
    });
  });

  it.each([
    ['update', BulkUpdateAboutMeMetadataTool],
    ['add', BulkAddAboutMeMetadataTool],
  ])(
    'the %s tool drops a stored details row whose label the new metadata sets',
    async (_name, Tool) => {
      (
        profileVersionService.getSingleItemSection as jest.Mock
      ).mockResolvedValueOnce({
        name: 'Ada',
        metadata: {
          details: [
            { key: 'Notice period', value: '30 days' },
            { key: 'Open to relocation', value: 'Yes' },
            { key: 'Languages', value: 'German' },
          ],
          languages: ['English'],
        },
      });
      const tool = new Tool(profileVersionService, 'user-1');

      await tool.invoke({ metadata: { notice_period: '60 days' } });

      expect(writtenMetadata()).toEqual({
        languages: ['English'],
        notice_period: '60 days',
        'Open to relocation': 'Yes',
      });
    },
  );

  it('lets a new details row replace a stored key of its label', async () => {
    (
      profileVersionService.getSingleItemSection as jest.Mock
    ).mockResolvedValueOnce({
      name: 'Ada',
      metadata: { 'Notice period': '30 days' },
    });
    const tool = new BulkUpdateAboutMeMetadataTool(
      profileVersionService,
      'user-1',
    );

    await tool.invoke({
      metadata: { details: [{ key: 'notice period', value: '60 days' }] },
    });

    expect(writtenMetadata()).toEqual({ 'notice period': '60 days' });
  });

  describe('store_extracted_facts schema', () => {
    const schema = sendExtractedFactsTool.schema as z.ZodTypeAny;
    const payload = (evidence: unknown) => ({
      data: {
        section_type: 'experience',
        items: [
          {
            canonical_id: 'experience-1',
            facts: [{ category: 'skills', items: ['DevOps'] }],
            evidence,
          },
        ],
      },
    });

    it('accepts evidence per highlight', () => {
      const result = schema.safeParse(
        payload([
          { highlight: 0, skills: ['DevOps'], metric: '60% faster deploys' },
          { highlight: 1, skills: ['Mentoring'] },
        ]),
      );

      expect(result.success).toBe(true);
    });

    it('keeps evidence optional', () => {
      expect(schema.safeParse(payload(undefined)).success).toBe(true);
    });

    it('rejects evidence without a numeric highlight index', () => {
      expect(
        schema.safeParse(payload([{ highlight: 'first', skills: [] }])).success,
      ).toBe(false);
    });
  });
});
