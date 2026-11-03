import { BulkAddSectionMetadataTool } from './bulk-add-section-metadata.tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

/** An in-memory draft store whose reads and writes yield, like a database. */
function fakeProfileService() {
  let stored: Record<string, unknown> = {
    job_title: 'Developer',
    metadata: {},
  };
  const service = {
    hasItem: jest.fn().mockResolvedValue(true),
    getProfileWithDrafts: jest.fn(async () => {
      const snapshot = JSON.parse(JSON.stringify(stored)) as Record<
        string,
        unknown
      >;
      await tick();
      return {
        drafts: [{ canonical_id: 'experience-1', data: snapshot }],
        active: [],
      };
    }),
    createDraftVersion: jest.fn(async (options: { data: unknown }) => {
      await tick();
      stored = options.data as Record<string, unknown>;
      return {
        id: 'draft-1',
        canonical_id: 'experience-1',
        version: 2,
        data: stored,
      };
    }),
  } as unknown as ProfileVersionService;
  return { service, read: () => stored };
}

describe('parallel profile writes for one user', () => {
  const call = (tool: BulkAddSectionMetadataTool, metadata: object) =>
    tool.invoke({
      sectionType: 'experience',
      canonicalId: 'experience-1',
      metadata,
    });

  it('keeps both updates when two tool calls run in the same step', async () => {
    const { service, read } = fakeProfileService();
    const tool = new BulkAddSectionMetadataTool(service, 'user-1');

    await Promise.all([
      call(tool, { technologies: ['Go'] }),
      call(tool, { skills: ['Mentoring'] }),
    ]);

    expect(read().metadata).toEqual({
      technologies: ['Go'],
      skills: ['Mentoring'],
    });
  });

  it('lets different users write at the same time', async () => {
    const first = fakeProfileService();
    const second = fakeProfileService();

    await Promise.all([
      call(new BulkAddSectionMetadataTool(first.service, 'user-1'), {
        skills: ['A'],
      }),
      call(new BulkAddSectionMetadataTool(second.service, 'user-2'), {
        skills: ['B'],
      }),
    ]);

    expect(first.read().metadata).toEqual({ skills: ['A'] });
    expect(second.read().metadata).toEqual({ skills: ['B'] });
  });
});
