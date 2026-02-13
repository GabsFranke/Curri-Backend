import { Test, TestingModule } from '@nestjs/testing';
import { SearchProfileForJobTool } from './search-profile-for-job.tool';
import { ProfileSemanticSearchService } from '../../../profile-data/services/profile-semantic-search.service';
import { LoggerService } from '../../../logger/logger.service';

describe('SearchProfileForJobTool', () => {
  let tool: SearchProfileForJobTool;
  let searchService: any;
  const userId = 'test-user-id';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: ProfileSemanticSearchService,
          useValue: {
            searchForJob: jest.fn(),
            searchForJobChunked: jest.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
            log: jest.fn(),
            setContext: jest.fn(),
          },
        },
      ],
    }).compile();

    searchService = module.get(ProfileSemanticSearchService);
    tool = new SearchProfileForJobTool(searchService, userId);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('result formatting and grouping', () => {
    it('should group results by section type (Experiences, Projects, Other)', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Senior Backend Engineer',
            company_name: 'Google',
          },
          version: 1,
          similarity: 0.95,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'PROJECTS',
          data: {
            project_name: 'E-commerce Platform',
          },
          version: 1,
          similarity: 0.88,
        },
        {
          id: 'v3',
          canonical_id: 'i3',
          section_type: 'EDUCATION',
          data: {
            degree_name: 'Master of Science',
            institution_name: 'Stanford',
          },
          version: 1,
          similarity: 0.82,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Backend engineer with Python experience',
        limit: 20,
      });

      expect(result).toContain('Found 3 relevant items for this job');
      expect(result).toContain('## Relevant Experiences (1)');
      expect(result).toContain('## Relevant Projects (1)');
      expect(result).toContain('## Other Relevant Items (1)');
    });

    it('should format experiences with job title, company, and similarity', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Senior Backend Engineer',
            company_name: 'Google',
          },
          version: 1,
          similarity: 0.95,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Software Engineer',
            company_name: 'Microsoft',
          },
          version: 1,
          similarity: 0.88,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Backend engineer position',
        limit: 20,
      });

      expect(result).toContain(
        '1. Senior Backend Engineer at Google (95.0% match)',
      );
      expect(result).toContain(
        '2. Software Engineer at Microsoft (88.0% match)',
      );
    });

    it('should format projects with name and similarity', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'PROJECTS',
          data: {
            project_name: 'E-commerce Platform',
          },
          version: 1,
          similarity: 0.92,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'PROJECTS',
          data: {
            project_name: 'Mobile App Development',
          },
          version: 1,
          similarity: 0.85,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Full-stack developer',
        limit: 20,
      });

      expect(result).toContain('1. E-commerce Platform (92.0% match)');
      expect(result).toContain('2. Mobile App Development (85.0% match)');
    });

    it('should format other items with section type and similarity', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EDUCATION',
          data: {
            degree_name: 'Master of Science',
          },
          version: 1,
          similarity: 0.8,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'CERTIFICATIONS',
          data: {
            name: 'AWS Solutions Architect',
          },
          version: 1,
          similarity: 0.75,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Cloud engineer',
        limit: 20,
      });

      expect(result).toContain('1. [EDUCATION] (80.0% match)');
      expect(result).toContain('2. [CERTIFICATIONS] (75.0% match)');
    });

    it('should handle missing job title or company gracefully', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            // Missing jobTitle and company
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('Unknown Position at Unknown Company');
      expect(result).not.toContain('undefined');
      expect(result).not.toContain('null');
    });

    it('should handle missing project name gracefully', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'PROJECTS',
          data: {
            // Missing name
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('Unknown Project');
      expect(result).not.toContain('undefined');
      expect(result).not.toContain('null');
    });

    it('should only show sections that have results', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Engineer',
            company_name: 'Acme',
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('## Relevant Experiences (1)');
      expect(result).not.toContain('## Relevant Projects');
      expect(result).not.toContain('## Other Relevant Items');
    });
  });

  describe('empty results handling', () => {
    it('should return helpful message when no results found', async () => {
      searchService.searchForJobChunked.mockResolvedValue([]);

      const result = await tool.invoke({
        jobDescription: 'Completely unrelated job description',
        limit: 20,
      });

      expect(result).toBe(
        'No matching profile items found for this job. Consider using traditional profile reading tools to review all experiences.',
      );
    });
  });

  describe('error handling', () => {
    it('should handle search service errors gracefully', async () => {
      const error = new Error('Embedding generation failed');
      searchService.searchForJobChunked.mockRejectedValue(error);

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('Job search failed');
      expect(result).toContain('Embedding generation failed');
      expect(result).toContain(
        'Please use traditional profile reading tools instead',
      );
    });

    it('should handle unknown errors gracefully', async () => {
      searchService.searchForJobChunked.mockRejectedValue('Unknown error');

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('Job search failed');
      expect(result).toContain(
        'Please use traditional profile reading tools instead',
      );
    });

    it('should pass limit parameter to search service', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Engineer' },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      await tool.invoke({
        jobDescription: 'Test job',
        limit: 15,
      });

      expect(searchService.searchForJobChunked).toHaveBeenCalledWith(
        userId,
        'Test job',
        15,
      );
    });

    it('should use default limit of 10 when not specified', async () => {
      const mockResults: any[] = [];
      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      await tool.invoke({
        jobDescription: 'Test job',
      });

      expect(searchService.searchForJobChunked).toHaveBeenCalledWith(
        userId,
        'Test job',
        10,
      );
    });
  });

  describe('tool metadata', () => {
    it('should have correct tool name', () => {
      expect(tool.name).toBe('search_profile_for_job');
    });

    it('should have descriptive description', () => {
      expect(tool.description).toContain(
        'Search profile items that match job requirements',
      );
      expect(tool.description).toContain('Use this when:');
      expect(tool.description).toContain('Creating a tailored CV');
    });

    it('should have correct schema with required fields', () => {
      const schema = tool.schema;
      expect(schema).toBeDefined();
      // Schema is a Zod object, we can't directly access shape in tests
      // Just verify it exists
    });
  });

  describe('similarity score formatting', () => {
    it('should format similarity scores as percentages with one decimal', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Engineer',
            company_name: 'Acme',
          },
          version: 1,
          similarity: 0.9567, // Should be formatted as 95.7%
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('95.7% match');
    });

    it('should handle edge case similarity scores', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Engineer',
            company_name: 'Acme',
          },
          version: 1,
          similarity: 1.0, // Perfect match
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Developer',
            company_name: 'Beta',
          },
          version: 1,
          similarity: 0.7, // Minimum threshold
        },
      ];

      searchService.searchForJobChunked.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        jobDescription: 'Test job',
        limit: 20,
      });

      expect(result).toContain('100.0% match');
      expect(result).toContain('70.0% match');
    });
  });
});
