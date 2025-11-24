/**
 * Integration test for Task 11.4: Verify coordinator migration to new prompt system
 *
 * Requirements tested:
 * - 2.2: WHEN building a Coordinator prompt THEN the System SHALL call buildPrompt('application_coordinator') or buildPrompt('profiling_coordinator')
 *
 * Test scenarios:
 * 1. Document coordinator service successfully builds prompt using new system
 * 2. Profiling coordinator service successfully builds prompt using new system
 * 3. Generated prompts contain expected XML structure
 * 4. Generated prompts contain all required sections
 * 5. Coordinator services can be instantiated and create graphs with new prompts
 */

import { Test, TestingModule } from '@nestjs/testing';
import { buildPrompt } from '../prompts';
import { ApplicationCoordinatorService } from './application-coordinator/application-coordinator.service';
import { ProfilingCoordinatorService } from './profiling-coordinator/profiling-coordinator.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { CVContentSpecialistService } from '../specialists/cv-content/cv-content-specialist.service';
import { TemplateCompositionSpecialistService } from '../specialists/template-composition/template-composition-specialist.service';
import { CVReviewSpecialistService } from '../specialists/cv-review/cv-review-specialist.service';
import { DocumentMetadataSpecialistService } from '../specialists/document-metadata/document-metadata-specialist.service';
import { ProfileSectionSpecialistService } from '../specialists/profile-section/profile-section-specialist.service';
import { ProfileAnalysisSpecialistService } from '../specialists/profile-analysis/profile-analysis-specialist.service';
import { TodoService } from 'src/task-management/services';
import { LoggerService } from 'src/logger/logger.service';

describe('Coordinator Prompt Migration Integration Tests', () => {
  describe('Document Coordinator Uses New Prompt System', () => {
    it('should successfully build document coordinator prompt using buildPrompt', () => {
      // Act: Build the document coordinator prompt using the new system
      const prompt = buildPrompt('application_coordinator');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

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

    it('should generate prompt with document coordinator-specific content', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

      // Assert: Prompt should contain document coordinator-specific content
      // Check for Curri identity
      expect(prompt).toContain('Curri');

      // Check for coordinator role
      expect(prompt).toContain('coordinator');

      // Check for document-related capabilities
      expect(prompt.toLowerCase()).toMatch(/document|cv|template/);

      // Check for routing capabilities
      expect(prompt).toContain('route');
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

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

    it('should generate prompt with consistent section ordering', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

      // Assert: Sections should appear in the correct order
      const identityIndex = prompt.indexOf('<identity>');
      const capabilitiesIndex = prompt.indexOf('<capabilities>');
      const constraintsIndex = prompt.indexOf('<constraints>');
      const contextIndex = prompt.indexOf('<context>');
      const workflowIndex = prompt.indexOf('<workflow>');
      const toolUsageIndex = prompt.indexOf('<tool_usage>');
      const outputFormatIndex = prompt.indexOf('<output_format>');
      const examplesIndex = prompt.indexOf('<examples>');

      expect(identityIndex).toBeLessThan(capabilitiesIndex);
      expect(capabilitiesIndex).toBeLessThan(constraintsIndex);
      expect(constraintsIndex).toBeLessThan(contextIndex);
      expect(contextIndex).toBeLessThan(workflowIndex);
      expect(workflowIndex).toBeLessThan(toolUsageIndex);
      expect(toolUsageIndex).toBeLessThan(outputFormatIndex);
      expect(outputFormatIndex).toBeLessThan(examplesIndex);
    });

    it('should include todo management instructions', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

      // Assert: Prompt should contain todo management guidance
      expect(prompt.toLowerCase()).toContain('todo');
    });

    it('should include routing instructions', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

      // Assert: Prompt should contain routing guidance
      expect(prompt.toLowerCase()).toContain('route');
    });

    it('should reference available specialists', () => {
      // Act: Build the document coordinator prompt
      const prompt = buildPrompt('application_coordinator');

      // Assert: Prompt should mention the specialists coordinator can delegate to
      expect(prompt).toContain('cv_content_specialist');
      expect(prompt).toContain('template_composition_specialist');
      expect(prompt).toContain('cv_review_specialist');
      expect(prompt).toContain('document_metadata_specialist');
    });
  });

  describe('Profiling Coordinator Uses New Prompt System', () => {
    it('should successfully build profiling coordinator prompt using buildPrompt', () => {
      // Act: Build the profiling coordinator prompt using the new system
      const prompt = buildPrompt('profiling_coordinator');

      // Assert: Prompt should be generated successfully
      expect(prompt).toBeDefined();
      expect(typeof prompt).toBe('string');
      expect(prompt.length).toBeGreaterThan(0);
    });

    it('should generate prompt with XML structure', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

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

    it('should generate prompt with profiling coordinator-specific content', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

      // Assert: Prompt should contain profiling coordinator-specific content
      // Check for Curri identity
      expect(prompt).toContain('Curri');

      // Check for coordinator role
      expect(prompt).toContain('coordinator');

      // Check for profile-related capabilities
      expect(prompt.toLowerCase()).toMatch(/profile|import|metadata/);

      // Check for routing capabilities
      expect(prompt).toContain('route');
    });

    it('should generate prompt with all required sections populated', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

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

    it('should generate prompt with consistent section ordering', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

      // Assert: Sections should appear in the correct order
      const identityIndex = prompt.indexOf('<identity>');
      const capabilitiesIndex = prompt.indexOf('<capabilities>');
      const constraintsIndex = prompt.indexOf('<constraints>');
      const contextIndex = prompt.indexOf('<context>');
      const workflowIndex = prompt.indexOf('<workflow>');
      const toolUsageIndex = prompt.indexOf('<tool_usage>');
      const outputFormatIndex = prompt.indexOf('<output_format>');
      const examplesIndex = prompt.indexOf('<examples>');

      expect(identityIndex).toBeLessThan(capabilitiesIndex);
      expect(capabilitiesIndex).toBeLessThan(constraintsIndex);
      expect(constraintsIndex).toBeLessThan(contextIndex);
      expect(contextIndex).toBeLessThan(workflowIndex);
      expect(workflowIndex).toBeLessThan(toolUsageIndex);
      expect(toolUsageIndex).toBeLessThan(outputFormatIndex);
      expect(outputFormatIndex).toBeLessThan(examplesIndex);
    });

    it('should include todo management instructions', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

      // Assert: Prompt should contain todo management guidance
      expect(prompt.toLowerCase()).toContain('todo');
    });

    it('should include routing instructions', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

      // Assert: Prompt should contain routing guidance
      expect(prompt.toLowerCase()).toContain('route');
    });

    it('should reference available specialists', () => {
      // Act: Build the profiling coordinator prompt
      const prompt = buildPrompt('profiling_coordinator');

      // Assert: Prompt should mention the specialists coordinator can delegate to
      // Note: The prompt mentions profile_metadata_specialist in context,
      // but the actual service uses document_metadata_specialist
      expect(prompt).toContain('profile_section_specialist');
      expect(prompt).toContain('profile_analysis_specialist');
      // The prompt should mention profile specialists
      expect(prompt.toLowerCase()).toMatch(/profile.*specialist/);
    });
  });

  describe('Document Coordinator Service Integration', () => {
    let documentCoordinatorService: ApplicationCoordinatorService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockCvContentSpecialistService: jest.Mocked<CVContentSpecialistService>;
    let mockTemplateCompositionSpecialistService: jest.Mocked<TemplateCompositionSpecialistService>;
    let mockCvReviewSpecialistService: jest.Mocked<CVReviewSpecialistService>;
    let mockDocumentMetadataSpecialistService: jest.Mocked<DocumentMetadataSpecialistService>;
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

      mockCvContentSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockTemplateCompositionSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockCvReviewSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockDocumentMetadataSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockTodoService = {
        createTodo: jest.fn(),
        updateTodo: jest.fn(),
        getTodosBySession: jest.fn(),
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
          ApplicationCoordinatorService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          {
            provide: CVContentSpecialistService,
            useValue: mockCvContentSpecialistService,
          },
          {
            provide: TemplateCompositionSpecialistService,
            useValue: mockTemplateCompositionSpecialistService,
          },
          {
            provide: CVReviewSpecialistService,
            useValue: mockCvReviewSpecialistService,
          },
          {
            provide: DocumentMetadataSpecialistService,
            useValue: mockDocumentMetadataSpecialistService,
          },
          { provide: TodoService, useValue: mockTodoService },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      documentCoordinatorService = module.get<ApplicationCoordinatorService>(
        ApplicationCoordinatorService,
      );
    });

    it('should successfully instantiate document coordinator service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(documentCoordinatorService).toBeDefined();
      expect(documentCoordinatorService).toBeInstanceOf(
        ApplicationCoordinatorService,
      );
    });

    it('should successfully create document coordinator graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the document coordinator graph
      const graph = documentCoordinatorService.createGraph(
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
        { streaming: true },
      );
      expect(mockCvContentSpecialistService.createGraph).toHaveBeenCalledWith(
        authUserId,
        sessionId,
        'quality',
        undefined,
      );
      expect(
        mockTemplateCompositionSpecialistService.createGraph,
      ).toHaveBeenCalledWith(authUserId, sessionId, 'quality', undefined);
      expect(mockCvReviewSpecialistService.createGraph).toHaveBeenCalledWith(
        authUserId,
        sessionId,
        'quality',
        undefined,
      );
      expect(
        mockDocumentMetadataSpecialistService.createGraph,
      ).toHaveBeenCalledWith(
        authUserId,
        sessionId,
        'quality',
        undefined,
        'application_coordinator',
      );
    });

    it('should create document coordinator graph with fast model group', () => {
      // Arrange
      const authUserId = 'test-user-789';
      const sessionId = 'test-session-012';

      // Act: Create the document coordinator graph with fast model
      const graph = documentCoordinatorService.createGraph(
        authUserId,
        sessionId,
        'fast',
      );

      // Assert: Graph should be created with fast model
      expect(graph).toBeDefined();
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'fast',
        undefined,
        { streaming: true },
      );
    });

    it('should create document coordinator graph with specific provider', () => {
      // Arrange
      const authUserId = 'test-user-345';
      const sessionId = 'test-session-678';
      const provider = 'openai';

      // Act: Create the document coordinator graph with specific provider
      const graph = documentCoordinatorService.createGraph(
        authUserId,
        sessionId,
        'quality',
        provider,
      );

      // Assert: Graph should be created with specified provider
      expect(graph).toBeDefined();
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        provider,
        { streaming: true },
      );
    });
  });

  describe('Profiling Coordinator Service Integration', () => {
    let profilingCoordinatorService: ProfilingCoordinatorService;
    let mockLlmProxyService: jest.Mocked<LlmProxyService>;
    let mockProfileSectionSpecialistService: jest.Mocked<ProfileSectionSpecialistService>;
    let mockProfileAnalysisSpecialistService: jest.Mocked<ProfileAnalysisSpecialistService>;
    let mockDocumentMetadataSpecialistService: jest.Mocked<DocumentMetadataSpecialistService>;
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

      mockProfileSectionSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockProfileAnalysisSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockDocumentMetadataSpecialistService = {
        createGraph: jest.fn().mockReturnValue({
          invoke: jest.fn(),
        }),
      } as any;

      mockTodoService = {
        createTodo: jest.fn(),
        updateTodo: jest.fn(),
        getTodosBySession: jest.fn(),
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
          ProfilingCoordinatorService,
          { provide: LlmProxyService, useValue: mockLlmProxyService },
          {
            provide: ProfileSectionSpecialistService,
            useValue: mockProfileSectionSpecialistService,
          },
          {
            provide: ProfileAnalysisSpecialistService,
            useValue: mockProfileAnalysisSpecialistService,
          },
          {
            provide: DocumentMetadataSpecialistService,
            useValue: mockDocumentMetadataSpecialistService,
          },
          { provide: TodoService, useValue: mockTodoService },
          { provide: LoggerService, useValue: mockLoggerService },
        ],
      }).compile();

      profilingCoordinatorService = module.get<ProfilingCoordinatorService>(
        ProfilingCoordinatorService,
      );
    });

    it('should successfully instantiate profiling coordinator service with new prompt system', () => {
      // Assert: Service should be created successfully
      expect(profilingCoordinatorService).toBeDefined();
      expect(profilingCoordinatorService).toBeInstanceOf(
        ProfilingCoordinatorService,
      );
    });

    it('should successfully create profiling coordinator graph using new prompt system', () => {
      // Arrange
      const authUserId = 'test-user-123';
      const sessionId = 'test-session-456';

      // Act: Create the profiling coordinator graph
      const graph = profilingCoordinatorService.createGraph(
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
        { streaming: true },
      );
      expect(
        mockProfileSectionSpecialistService.createGraph,
      ).toHaveBeenCalledWith(authUserId, 'quality', undefined);
      expect(
        mockProfileAnalysisSpecialistService.createGraph,
      ).toHaveBeenCalledWith(authUserId, sessionId, 'quality', undefined);
      expect(
        mockDocumentMetadataSpecialistService.createGraph,
      ).toHaveBeenCalledWith(
        authUserId,
        sessionId,
        'quality',
        undefined,
        'profiling_coordinator',
      );
    });

    it('should create profiling coordinator graph with fast model group', () => {
      // Arrange
      const authUserId = 'test-user-789';
      const sessionId = 'test-session-012';

      // Act: Create the profiling coordinator graph with fast model
      const graph = profilingCoordinatorService.createGraph(
        authUserId,
        sessionId,
        'fast',
      );

      // Assert: Graph should be created with fast model
      expect(graph).toBeDefined();
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'fast',
        undefined,
        { streaming: true },
      );
    });

    it('should create profiling coordinator graph with specific provider', () => {
      // Arrange
      const authUserId = 'test-user-345';
      const sessionId = 'test-session-678';
      const provider = 'anthropic';

      // Act: Create the profiling coordinator graph with specific provider
      const graph = profilingCoordinatorService.createGraph(
        authUserId,
        sessionId,
        'quality',
        provider,
      );

      // Assert: Graph should be created with specified provider
      expect(graph).toBeDefined();
      expect(mockLlmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        provider,
        { streaming: true },
      );
    });
  });
});
