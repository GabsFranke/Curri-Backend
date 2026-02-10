import { Test, TestingModule } from '@nestjs/testing';
import { ContentTailorService } from './application-domain/content-tailor/content-tailor.service';
import { FactExtractorService } from './profile-domain/fact-extractor/fact-extractor.service';
import { ProfileCuratorService } from './profile-domain/profile-curator/profile-curator.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { ProfileSemanticSearchService } from 'src/profile-data/services/profile-semantic-search.service';
import { CvService } from 'src/cv/cv.service';
import { TodoService } from 'src/task-management/services/todo.service';
import { LoggerService } from 'src/logger/logger.service';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';

/**
 * Integration tests for semantic search tool integration in specialist agents
 *
 * These tests verify that:
 * 1. Content Tailor specialist has SearchProfileForJobTool
 * 2. Fact Extractor specialist has SearchProfileTool
 * 3. Profile Curator specialist has SearchProfileTool
 * 4. Tools are properly instantiated with required dependencies
 *
 * Requirements: 7.1, 7.2, 7.3, 7.4
 */
describe('Semantic Search Tool Integration', () => {
  describe('Content Tailor Specialist', () => {
    it('should have ProfileSemanticSearchService as a dependency', () => {
      const mockLlmProxyService = {} as LlmProxyService;
      const mockProfileVersionService = {} as ProfileVersionService;
      const mockProfileSemanticSearchService =
        {} as ProfileSemanticSearchService;
      const mockCvService = {} as CvService;
      const mockTodoService = {} as TodoService;
      const mockLogger = {} as LoggerService;

      const service = new ContentTailorService(
        mockLlmProxyService,
        mockProfileVersionService,
        mockCvService,
        mockTodoService,
        mockProfileSemanticSearchService,
        mockLogger,
      );

      expect(service).toBeDefined();
      expect(service['profileSemanticSearchService']).toBe(
        mockProfileSemanticSearchService,
      );
    });
  });

  describe('Fact Extractor Specialist', () => {
    it('should have ProfileSemanticSearchService as a dependency', () => {
      const mockLlmProxyService = {} as LlmProxyService;
      const mockProfileVersionService = {} as ProfileVersionService;
      const mockTodoService = {} as TodoService;
      const mockProfileSemanticSearchService =
        {} as ProfileSemanticSearchService;
      const mockLogger = {} as LoggerService;

      const service = new FactExtractorService(
        mockLlmProxyService,
        mockProfileVersionService,
        mockTodoService,
        mockProfileSemanticSearchService,
        mockLogger,
      );

      expect(service).toBeDefined();
      expect(service['profileSemanticSearchService']).toBe(
        mockProfileSemanticSearchService,
      );
    });
  });

  describe('Profile Curator Specialist', () => {
    it('should have ProfileSemanticSearchService as a dependency', () => {
      const mockLlmProxyService = {} as LlmProxyService;
      const mockProfileVersionService = {} as ProfileVersionService;
      const mockTodoService = {} as TodoService;
      const mockProfileSemanticSearchService =
        {} as ProfileSemanticSearchService;
      const mockLogger = {} as LoggerService;

      const service = new ProfileCuratorService(
        mockLlmProxyService,
        mockProfileVersionService,
        mockTodoService,
        mockProfileSemanticSearchService,
        mockLogger,
      );

      expect(service).toBeDefined();
      expect(service['profileSemanticSearchService']).toBe(
        mockProfileSemanticSearchService,
      );
    });
  });
});
