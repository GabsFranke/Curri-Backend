/**
 * Integration test for Task 13.6: Verify specialist migration to new prompt system
 *
 * Requirements tested:
 * - 2.3: WHEN building a Specialist prompt THEN the System SHALL call buildPrompt('profile_analysis_specialist') or similar for each specialist
 *
 * Test scenarios:
 * 1. Profile Analysis Specialist service successfully builds prompt using new system
 * 2. Profile Import Specialist service successfully builds prompt using new system
 * 3. Profile Metadata Specialist service successfully builds prompt using new system
 * 4. Profile Section Specialist service successfully builds prompt using new system
 * 5. Generated prompts contain expected XML structure
 * 6. Generated prompts contain all required sections
 * 7. Specialist services can be instantiated and create graphs with new prompts
 */

import { Test, TestingModule } from '@nestjs/testing';
import { buildPrompt } from '../prompts';
import { ProfileAnalysisSpecialistService } from './profile-analysis/profile-analysis-specialist.service';
import { ProfileImportSpecialistService } from './profile-import/profile-import-specialist.service';
import { ProfileMetadataSpecialistService } from './profile-metadata/profile-metadata-specialist.service';
import { ProfileSectionSpecialistService } from './profile-section/profile-section-specialist.service';
import { CVContentSpecialistService } from './cv-content/cv-content-specialist.service';
import { CVReviewSpecialistService } from './cv-review/cv-review-specialist.service';
import { DocumentMetadataSpecialistService } from './document-metadata/document-metadata-specialist.service';
import { TemplateCompositionSpecialistService } from './template-composition/template-composition-specialist.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { LoggerService } from 'src/logger/logger.service';
import { CvService } from 'src/cv/cv.service';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';
import { TodoService } from 'src/task-management/services';

describe('Specialist Prompt Migration Integration Tests', () => {
  describe('Profile Analysis Specialist Uses New Prompt System', () => {
    it('should successfully build profile analysis specialist prompt using buildPrompt', () => {
      // Act: Build the profile analysis specialist prompt using the new system
      const prompt = buildPrompt('profile_analysis_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the profile analysis specialist prompt
      const prompt = buildPrompt('profile_analysis_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with profile analysis-specific content', () => {
      // Act: Build the profile analysis specialist prompt
      const prompt = buildPrompt('profile_analysis_specialist');

      // Assert: Prompt should contain profile analysis-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|analysis|profile/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the profile analysis specialist prompt
      const prompt = buildPrompt('profile_analysis_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('Profile Import Specialist Uses New Prompt System', () => {
    it('should successfully build profile import specialist prompt using buildPrompt', () => {
      // Act: Build the profile import specialist prompt using the new system
      const prompt = buildPrompt('profile_import_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the profile import specialist prompt
      const prompt = buildPrompt('profile_import_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with profile import-specific content', () => {
      // Act: Build the profile import specialist prompt
      const prompt = buildPrompt('profile_import_specialist');

      // Assert: Prompt should contain profile import-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|import|profile/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the profile import specialist prompt
      const prompt = buildPrompt('profile_import_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('Profile Metadata Specialist Uses New Prompt System', () => {
    it('should successfully build profile metadata specialist prompt using buildPrompt', () => {
      // Act: Build the profile metadata specialist prompt using the new system
      const prompt = buildPrompt('profile_metadata_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the profile metadata specialist prompt
      const prompt = buildPrompt('profile_metadata_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with profile metadata-specific content', () => {
      // Act: Build the profile metadata specialist prompt
      const prompt = buildPrompt('profile_metadata_specialist');

      // Assert: Prompt should contain profile metadata-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|metadata|profile/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the profile metadata specialist prompt
      const prompt = buildPrompt('profile_metadata_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('Profile Section Specialist Uses New Prompt System', () => {
    it('should successfully build profile section specialist prompt using buildPrompt', () => {
      // Act: Build the profile section specialist prompt using the new system
      const prompt = buildPrompt('profile_section_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the profile section specialist prompt
      const prompt = buildPrompt('profile_section_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with profile section-specific content', () => {
      // Act: Build the profile section specialist prompt
      const prompt = buildPrompt('profile_section_specialist');

      // Assert: Prompt should contain profile section-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|section|profile/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the profile section specialist prompt
      const prompt = buildPrompt('profile_section_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('Profile Analysis Specialist Service Integration', () => {
    let profileAnalysisSpecialistService: ProfileAnalysisSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockProfileDataService: jest.Mocked<ProfileDataService>;
    let mockProfileVersionService: jest.Mocked<ProfileVersionService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockProfileDataService = {} as any;

      mockProfileVersionService = {
        getLatestVersion: jest.fn(),
      } as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ProfileAnalysisSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: ProfileDataService, useValue: mockProfileDataService },
          {
            provide: ProfileVersionService,
            useValue: mockProfileVersionService,
          },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      profileAnalysisSpecialistService =
        module.get<ProfileAnalysisSpecialistService>(
          ProfileAnalysisSpecialistService,
        );
    });

    it('should successfully instantiate profile analysis specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(profileAnalysisSpecialistService).toBeDefined();
      expect(profileAnalysisSpecialistService).toBeInstanceOf(
        ProfileAnalysisSpecialistService,
      );
    });

    it('should successfully create profile analysis specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the profile analysis specialist graph
      const graph = profileAnalysisSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('Profile Import Specialist Service Integration', () => {
    let profileImportSpecialistService: ProfileImportSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockProfileDataService: jest.Mocked<ProfileDataService>;
    let mockProfileVersionService: jest.Mocked<ProfileVersionService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockProfileDataService = {} as any;

      mockProfileVersionService = {
        getLatestVersion: jest.fn(),
      } as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ProfileImportSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: ProfileDataService, useValue: mockProfileDataService },
          {
            provide: ProfileVersionService,
            useValue: mockProfileVersionService,
          },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      profileImportSpecialistService =
        module.get<ProfileImportSpecialistService>(
          ProfileImportSpecialistService,
        );
    });

    it('should successfully instantiate profile import specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(profileImportSpecialistService).toBeDefined();
      expect(profileImportSpecialistService).toBeInstanceOf(
        ProfileImportSpecialistService,
      );
    });

    it('should successfully create profile import specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';

      // Act: Create the profile import specialist graph
      const graph = profileImportSpecialistService.createGraph(
        authUserId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('Profile Metadata Specialist Service Integration', () => {
    let profileMetadataSpecialistService: ProfileMetadataSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockProfileDataService: jest.Mocked<ProfileDataService>;
    let mockProfileVersionService: jest.Mocked<ProfileVersionService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockProfileDataService = {} as any;

      mockProfileVersionService = {
        getLatestVersion: jest.fn(),
      } as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ProfileMetadataSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: ProfileDataService, useValue: mockProfileDataService },
          {
            provide: ProfileVersionService,
            useValue: mockProfileVersionService,
          },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      profileMetadataSpecialistService =
        module.get<ProfileMetadataSpecialistService>(
          ProfileMetadataSpecialistService,
        );
    });

    it('should successfully instantiate profile metadata specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(profileMetadataSpecialistService).toBeDefined();
      expect(profileMetadataSpecialistService).toBeInstanceOf(
        ProfileMetadataSpecialistService,
      );
    });

    it('should successfully create profile metadata specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the profile metadata specialist graph
      const graph = profileMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('Profile Section Specialist Service Integration', () => {
    let profileSectionSpecialistService: ProfileSectionSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockProfileDataService: jest.Mocked<ProfileDataService>;
    let mockProfileVersionService: jest.Mocked<ProfileVersionService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockProfileDataService = {} as any;

      mockProfileVersionService = {
        getLatestVersion: jest.fn(),
      } as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          ProfileSectionSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: ProfileDataService, useValue: mockProfileDataService },
          {
            provide: ProfileVersionService,
            useValue: mockProfileVersionService,
          },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      profileSectionSpecialistService =
        module.get<ProfileSectionSpecialistService>(
          ProfileSectionSpecialistService,
        );
    });

    it('should successfully instantiate profile section specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(profileSectionSpecialistService).toBeDefined();
      expect(profileSectionSpecialistService).toBeInstanceOf(
        ProfileSectionSpecialistService,
      );
    });

    it('should successfully create profile section specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';

      // Act: Create the profile section specialist graph
      const graph = profileSectionSpecialistService.createGraph(
        authUserId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('CV Content Specialist Uses New Prompt System', () => {
    it('should successfully build cv content specialist prompt using buildPrompt', () => {
      // Act: Build the cv content specialist prompt using the new system
      const prompt = buildPrompt('cv_content_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the cv content specialist prompt
      const prompt = buildPrompt('cv_content_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with cv content-specific content', () => {
      // Act: Build the cv content specialist prompt
      const prompt = buildPrompt('cv_content_specialist');

      // Assert: Prompt should contain cv content-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|cv|content/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the cv content specialist prompt
      const prompt = buildPrompt('cv_content_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('CV Review Specialist Uses New Prompt System', () => {
    it('should successfully build cv review specialist prompt using buildPrompt', () => {
      // Act: Build the cv review specialist prompt using the new system
      const prompt = buildPrompt('cv_review_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the cv review specialist prompt
      const prompt = buildPrompt('cv_review_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with cv review-specific content', () => {
      // Act: Build the cv review specialist prompt
      const prompt = buildPrompt('cv_review_specialist');

      // Assert: Prompt should contain cv review-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|cv|review/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the cv review specialist prompt
      const prompt = buildPrompt('cv_review_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('Document Metadata Specialist Uses New Prompt System', () => {
    it('should successfully build document metadata specialist prompt using buildPrompt', () => {
      // Act: Build the document metadata specialist prompt using the new system
      const prompt = buildPrompt('document_metadata_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the document metadata specialist prompt
      const prompt = buildPrompt('document_metadata_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with document metadata-specific content', () => {
      // Act: Build the document metadata specialist prompt
      const prompt = buildPrompt('document_metadata_specialist');

      // Assert: Prompt should contain document metadata-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|document|metadata/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the document metadata specialist prompt
      const prompt = buildPrompt('document_metadata_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('Template Composition Specialist Uses New Prompt System', () => {
    it('should successfully build template composition specialist prompt using buildPrompt', () => {
      // Act: Build the template composition specialist prompt using the new system
      const prompt = buildPrompt('template_composition_specialist');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the template composition specialist prompt
      const prompt = buildPrompt('template_composition_specialist');

      // Assert: Prompt should contain XML tags for all required sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('</identity>');
      expect(prompt).toContain('<capabilities>');
      expect(prompt).toContain('</capabilities>');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('</constraints>');
      expect(prompt).toContain('<context>');
      expect(prompt).toContain('</context>');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('</workflow>');
      expect(prompt).toContain('<tool_usage>');
      expect(prompt).toContain('</tool_usage>');
      expect(prompt).toContain('<output_format>');
      expect(prompt).toContain('</output_format>');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('</examples>');
    });

    it('should generate prompt with template composition-specific content', () => {
      // Act: Build the template composition specialist prompt
      const prompt = buildPrompt('template_composition_specialist');

      // Assert: Prompt should contain template composition-specific content
      expect(prompt).toContain('Curri');
      expect(prompt.toLowerCase()).toMatch(/specialist|template|composition/);
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the template composition specialist prompt
      const prompt = buildPrompt('template_composition_specialist');

      // Assert: Each section should have content (not just empty tags)
      const sections = [
        'identity',
        'capabilities',
        'constraints',
        'context',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      sections.forEach((section) => {
        const sectionRegex = new RegExp(
          `<${section}>\\s*([\\s\\S]+?)\\s*</${section}>`,
        );
        const match = prompt.match(sectionRegex);

        expect(match).not.toBeNull();
        expect(match?.[1].trim().length).toBeGreaterThan(0);
      });
    });
  });

  describe('CV Content Specialist Service Integration', () => {
    let cvContentSpecialistService: CVContentSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockCvService: jest.Mocked<CvService>;
    let mockProfileDataService: jest.Mocked<ProfileDataService>;
    let mockProfileVersionService: jest.Mocked<ProfileVersionService>;
    let mockTemplatesService: jest.Mocked<TemplatesService>;
    let mockTodoService: jest.Mocked<TodoService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockCvService = {} as any;
      mockProfileDataService = {} as any;
      mockProfileVersionService = {} as any;
      mockTemplatesService = {} as any;
      mockTodoService = {} as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CVContentSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: CvService, useValue: mockCvService },
          { provide: ProfileDataService, useValue: mockProfileDataService },
          {
            provide: ProfileVersionService,
            useValue: mockProfileVersionService,
          },
          { provide: TemplatesService, useValue: mockTemplatesService },
          { provide: TodoService, useValue: mockTodoService },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      cvContentSpecialistService = module.get<CVContentSpecialistService>(
        CVContentSpecialistService,
      );
    });

    it('should successfully instantiate cv content specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(cvContentSpecialistService).toBeDefined();
      expect(cvContentSpecialistService).toBeInstanceOf(
        CVContentSpecialistService,
      );
    });

    it('should successfully create cv content specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the cv content specialist graph
      const graph = cvContentSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('CV Review Specialist Service Integration', () => {
    let cvReviewSpecialistService: CVReviewSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockCvService: jest.Mocked<CvService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockCvService = {} as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CVReviewSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: CvService, useValue: mockCvService },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      cvReviewSpecialistService = module.get<CVReviewSpecialistService>(
        CVReviewSpecialistService,
      );
    });

    it('should successfully instantiate cv review specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(cvReviewSpecialistService).toBeDefined();
      expect(cvReviewSpecialistService).toBeInstanceOf(
        CVReviewSpecialistService,
      );
    });

    it('should successfully create cv review specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the cv review specialist graph
      const graph = cvReviewSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('Document Metadata Specialist Service Integration', () => {
    let documentMetadataSpecialistService: DocumentMetadataSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          DocumentMetadataSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      documentMetadataSpecialistService =
        module.get<DocumentMetadataSpecialistService>(
          DocumentMetadataSpecialistService,
        );
    });

    it('should successfully instantiate document metadata specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(documentMetadataSpecialistService).toBeDefined();
      expect(documentMetadataSpecialistService).toBeInstanceOf(
        DocumentMetadataSpecialistService,
      );
    });

    it('should successfully create document metadata specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the document metadata specialist graph
      const graph = documentMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });

  describe('Template Composition Specialist Service Integration', () => {
    let templateCompositionSpecialistService: TemplateCompositionSpecialistService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockTemplatesService: jest.Mocked<TemplatesService>;
    let mockTemplateValidationService: jest.Mocked<TemplateValidationService>;
    let mockLoggerService: jest.Mocked<LoggerService>;

    beforeEach(async () => {
      // Create mock services
      mockLlmProxyService = {
        getChatModel: jest.fn().mockReturnValue({
          bindTools: jest.fn().mockReturnThis(),
          invoke: jest.fn(),
        }),
      } as any;

      mockTemplatesService = {} as any;
      mockTemplateValidationService = {} as any;

      mockLoggerService = {
        setPath: jest.fn(),
        setContext: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as any;

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          TemplateCompositionSpecialistService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          { provide: TemplatesService, useValue: mockTemplatesService },
          {
            provide: TemplateValidationService,
            useValue: mockTemplateValidationService,
          },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      templateCompositionSpecialistService =
        module.get<TemplateCompositionSpecialistService>(
          TemplateCompositionSpecialistService,
        );
    });

    it('should successfully instantiate template composition specialist service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(templateCompositionSpecialistService).toBeDefined();
      expect(templateCompositionSpecialistService).toBeInstanceOf(
        TemplateCompositionSpecialistService,
      );
    });

    it('should successfully create template composition specialist graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the template composition specialist graph
      const graph = templateCompositionSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality',
      );

      // Assert: Graph should be created successfully
      expect(graph).toBeDefined();
      expect(typeof graph).toBe('object');

      // Verify that the service called necessary dependencies
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: false },
      );
    });
  });
});
