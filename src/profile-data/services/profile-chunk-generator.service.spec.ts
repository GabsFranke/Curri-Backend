import { ChunkType, SectionType } from '@prisma/client';
import { ProfileChunkGeneratorService } from './profile-chunk-generator.service';
import { LoggerService } from '../../logger/logger.service';

describe('ProfileChunkGeneratorService metadata chunks', () => {
  const logger = {
    setContext: jest.fn(),
    warn: jest.fn(),
  } as unknown as LoggerService;
  const service = new ProfileChunkGeneratorService(logger);

  const metadataTexts = (data: unknown, sectionType: SectionType) =>
    service
      .generateChunks(data, sectionType)
      .filter((chunk) => chunk.type === ChunkType.METADATA)
      .map((chunk) => chunk.text);

  it("puts each highlight's evidence skills and metric in a chunk, without the index", () => {
    const texts = metadataTexts(
      {
        job_title: 'Developer',
        company_name: 'Acme',
        highlights: ['Cut deploy time by 60%', 'Mentored engineers'],
        metadata: {
          skills: ['DevOps', 'Leadership'],
          evidence: [
            { highlight: 0, skills: ['Kubernetes', 'CI/CD'], metric: '60%' },
            { highlight: 1, skills: ['Mentoring'] },
            { highlight: 2, skills: [] },
          ],
        },
      },
      SectionType.EXPERIENCE,
    );

    expect(texts).toEqual([
      'DevOps Leadership',
      'Kubernetes CI/CD 60%',
      'Mentoring',
    ]);
  });

  it('keeps chunking legacy metadata as before', () => {
    const texts = metadataTexts(
      {
        project_name: 'Curri',
        metadata: {
          technologies: ['NestJS'],
          languages: [{ English: 'C2' }],
          team_size: '5',
        },
      },
      SectionType.PROJECTS,
    );

    expect(texts).toEqual(['NestJS', 'C2']);
  });
});
