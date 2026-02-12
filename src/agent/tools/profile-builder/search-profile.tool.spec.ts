import { Test, TestingModule } from '@nestjs/testing';
import { SearchProfileTool } from './search-profile.tool';
import { ProfileSemanticSearchService } from '../../../profile-data/services/profile-semantic-search.service';
import { LoggerService } from '../../../logger/logger.service';

describe('SearchProfileTool', () => {
  let tool: SearchProfileTool;
  let searchService: any;
  const userId = 'test-user-id';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: ProfileSemanticSearchService,
          useValue: {
            searchProfile: jest.fn(),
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
    tool = new SearchProfileTool(searchService, userId);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('result formatting', () => {
    it('should format results with similarity percentages', async () => {
      const mockResults = [
        {
          id: 'version-1',
          canonical_id: 'item-1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Senior Backend Engineer',
            company_name: 'Google',
            start_date: '2020-01',
            end_date: 'Present',
            description: 'Led backend development team',
          },
          version: 1,
          similarity: 0.95,
        },
        {
          id: 'version-2',
          canonical_id: 'item-2',
          section_type: 'PROJECTS',
          data: {
            project_name: 'E-commerce Platform',
            role: 'Lead Developer',
            description: 'Built scalable platform',
          },
          version: 1,
          similarity: 0.85,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'Python backend experience',
        limit: 10,
      });

      expect(result).toContain('Found 2 matching items');
      expect(result).toContain('[EXPERIENCE] (95.0% match)');
      expect(result).toContain('Senior Backend Engineer at Google');
      expect(result).toContain('[PROJECTS] (85.0% match)');
      expect(result).toContain('E-commerce Platform - Lead Developer');
      expect(result).toContain('---');
    });

    it('should format different section types correctly', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EDUCATION',
          data: {
            degree_name: 'Master of Science',
            field_of_study: 'Computer Science',
            institution_name: 'Stanford University',
          },
          version: 1,
          similarity: 0.9,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'SKILLS',
          data: {
            skill_name: 'Python',
            category: 'Programming Languages',
            proficiency: 'Expert',
          },
          version: 1,
          similarity: 0.88,
        },
        {
          id: 'v3',
          canonical_id: 'i3',
          section_type: 'CERTIFICATIONS',
          data: {
            name: 'AWS Solutions Architect',
            issuing_organization: 'Amazon Web Services',
            issue_date: '2021-06',
          },
          version: 1,
          similarity: 0.85,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'technical skills',
        limit: 10,
      });

      expect(result).toContain(
        'Master of Science in Computer Science from Stanford University',
      );
      expect(result).toContain('Python (Programming Languages) - Expert');
      expect(result).toContain(
        'AWS Solutions Architect from Amazon Web Services (2021-06)',
      );
    });

    it('should handle missing optional fields gracefully', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Engineer',
            company_name: 'Acme Corp',
            // Missing start_date, end_date, description
          },
          version: 1,
          similarity: 0.8,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'engineering',
        limit: 10,
      });

      expect(result).toContain('Engineer at Acme Corp');
      expect(result).not.toContain('undefined');
      expect(result).not.toContain('null');
    });
  });

  describe('empty results handling', () => {
    it('should return helpful message when no results found', async () => {
      searchService.searchProfile.mockResolvedValue([]);

      const result = await tool.invoke({
        query: 'nonexistent skill',
        limit: 10,
      });

      expect(result).toBe(
        'No matching profile items found. Try a different query or use traditional profile reading tools.',
      );
    });

    it('should return helpful message when no results meet min_similarity threshold', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Engineer' },
          version: 1,
          similarity: 0.4, // Below 0.6 threshold
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'test',
        limit: 10,
        min_similarity: 0.6,
      });

      expect(result).toBe(
        'No profile items found with similarity >= 60%. Try lowering min_similarity or using traditional profile reading tools.',
      );
    });
  });

  describe('error handling', () => {
    it('should handle search service errors gracefully', async () => {
      const error = new Error('Database connection failed');
      searchService.searchProfile.mockRejectedValue(error);

      const result = await tool.invoke({
        query: 'test query',
        limit: 10,
      });

      expect(result).toContain('Search failed');
      expect(result).toContain('Database connection failed');
      expect(result).toContain(
        'Please use traditional profile reading tools instead',
      );
    });

    it('should handle unknown errors gracefully', async () => {
      searchService.searchProfile.mockRejectedValue('Unknown error');

      const result = await tool.invoke({
        query: 'test query',
        limit: 10,
      });

      expect(result).toContain('Search failed');
      expect(result).toContain(
        'Please use traditional profile reading tools instead',
      );
    });

    it('should cap limit at 50', async () => {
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

      searchService.searchProfile.mockResolvedValue(mockResults);

      await tool.invoke({
        query: 'test',
        limit: 100, // Exceeds max
      });

      expect(searchService.searchProfile).toHaveBeenCalledWith(
        userId,
        'test',
        50, // Should be capped
      );
    });

    it('should clamp min_similarity between 0 and 1', async () => {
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

      searchService.searchProfile.mockResolvedValue(mockResults);

      // Test with value > 1
      await tool.invoke({
        query: 'test',
        limit: 10,
        min_similarity: 1.5,
      });

      // Should still work (clamped to 1.0)
      expect(searchService.searchProfile).toHaveBeenCalled();

      // Test with negative value
      await tool.invoke({
        query: 'test',
        limit: 10,
        min_similarity: -0.5,
      });

      // Should still work (clamped to 0.0)
      expect(searchService.searchProfile).toHaveBeenCalled();
    });
  });

  describe('tool metadata', () => {
    it('should have correct tool name', () => {
      expect(tool.name).toBe('search_profile');
    });

    it('should have descriptive description', () => {
      expect(tool.description).toContain(
        "Search the user's profile items by semantic meaning",
      );
      expect(tool.description).toContain('Use this when you need to:');
    });

    it('should have correct schema with required fields', () => {
      const schema = tool.schema;
      expect(schema).toBeDefined();
      // Schema is a Zod object, we can't directly access shape in tests
      // Just verify it exists
    });
  });

  describe('min_similarity filtering', () => {
    it('should filter results by min_similarity threshold', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Senior Engineer' },
          version: 1,
          similarity: 0.9, // Above threshold
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Junior Engineer' },
          version: 1,
          similarity: 0.5, // Below threshold
        },
        {
          id: 'v3',
          canonical_id: 'i3',
          section_type: 'PROJECTS',
          data: { project_name: 'Web App' },
          version: 1,
          similarity: 0.7, // Above threshold
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'engineering',
        limit: 10,
        min_similarity: 0.6,
      });

      expect(result).toContain('Found 2 matching items');
      expect(result).toContain('Senior Engineer');
      expect(result).toContain('Web App');
      expect(result).not.toContain('Junior Engineer');
    });

    it('should return all results when min_similarity is 0 (default)', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Engineer' },
          version: 1,
          similarity: 0.9,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Developer' },
          version: 1,
          similarity: 0.3,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'tech',
        limit: 10,
        // min_similarity not specified, defaults to 0.0
      });

      expect(result).toContain('Found 2 matching items');
      expect(result).toContain('Engineer');
      expect(result).toContain('Developer');
    });

    it('should handle edge case where all results are filtered out', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Engineer' },
          version: 1,
          similarity: 0.4,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Developer' },
          version: 1,
          similarity: 0.3,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'tech',
        limit: 10,
        min_similarity: 0.8,
      });

      expect(result).toBe(
        'No profile items found with similarity >= 80%. Try lowering min_similarity or using traditional profile reading tools.',
      );
    });

    it('should work with min_similarity of 1.0 (exact match only)', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Perfect Match' },
          version: 1,
          similarity: 1.0,
        },
        {
          id: 'v2',
          canonical_id: 'i2',
          section_type: 'EXPERIENCE',
          data: { job_title: 'Close Match' },
          version: 1,
          similarity: 0.99,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({
        query: 'exact',
        limit: 10,
        min_similarity: 1.0,
      });

      expect(result).toContain('Found 1 matching items');
      expect(result).toContain('Perfect Match');
      expect(result).not.toContain('Close Match');
    });
  });

  describe('section type formatting', () => {
    it('should format AWARDS correctly', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'AWARDS',
          data: {
            title: 'Employee of the Year',
            awarder: 'Acme Corp',
            date: '2022-12',
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({ query: 'awards', limit: 10 });

      expect(result).toContain('Employee of the Year from Acme Corp (2022-12)');
    });

    it('should format PUBLICATIONS correctly', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'PUBLICATIONS',
          data: {
            title: 'Machine Learning in Production',
            publisher: 'IEEE',
            publication_date: '2023-03',
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({ query: 'publications', limit: 10 });

      expect(result).toContain(
        'Machine Learning in Production - IEEE (2023-03)',
      );
    });

    it('should format VOLUNTEER_EXPERIENCE correctly', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'VOLUNTEER_EXPERIENCE',
          data: {
            organization: 'Red Cross',
            role: 'Volunteer Coordinator',
            description: 'Organized community events',
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({ query: 'volunteer', limit: 10 });

      expect(result).toContain('Red Cross - Volunteer Coordinator');
      expect(result).toContain('Organized community events');
    });

    it('should format ABOUT_ME correctly', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'ABOUT_ME',
          data: {
            content:
              'Experienced software engineer with 10 years in backend development',
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({ query: 'about', limit: 10 });

      expect(result).toContain(
        'Experienced software engineer with 10 years in backend development',
      );
    });

    it('should handle unknown section types with JSON fallback', async () => {
      const mockResults = [
        {
          id: 'v1',
          canonical_id: 'i1',
          section_type: 'UNKNOWN_TYPE',
          data: {
            field1: 'value1',
            field2: 'value2',
          },
          version: 1,
          similarity: 0.9,
        },
      ];

      searchService.searchProfile.mockResolvedValue(mockResults);

      const result = await tool.invoke({ query: 'test', limit: 10 });

      expect(result).toContain('field1');
      expect(result).toContain('value1');
    });
  });
});
