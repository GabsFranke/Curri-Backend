/**
 * Type Safety Property Tests
 *
 * These tests verify type safety properties for the prompt system:
 * - Type Safety for Agent Names
 * - Required Component Validation
 *
 * Feature: unified-agent-prompt-refactor
 * Type Safety for Agent Names
 * Required Component Validation
 */

import { buildPrompt } from './build-prompt';
import { AgentName, AgentPromptConfig } from './types';
import {
  SUPERVISOR_CONFIG,
  APPLICATION_COORDINATOR_CONFIG,
  PROFILING_COORDINATOR_CONFIG,
  DESIGN_COORDINATOR_CONFIG,
  PROFILE_INTERVIEWER_SPECIALIST_CONFIG,
  FACT_EXTRACTOR_SPECIALIST_CONFIG,
  PROFILE_TAILOR_SPECIALIST_CONFIG,
  PROFILE_COACH_SPECIALIST_CONFIG,
  PROFILE_CURATOR_SPECIALIST_CONFIG,
  JOB_ANALYST_SPECIALIST_CONFIG,
  CONTENT_TAILOR_SPECIALIST_CONFIG,
  CV_ASSEMBLER_SPECIALIST_CONFIG,
  DESIGN_DIRECTOR_SPECIALIST_CONFIG,
  TEMPLATE_ENGINEER_SPECIALIST_CONFIG,
} from './config-registry';

describe('Type Safety Properties', () => {
  describe('Property 9: Type Safety for Agent Names', () => {
    /**
     * Property 9: Type Safety for Agent Names
     * For any valid agent name (in the AgentName type), calling buildPrompt should succeed.
     * For any invalid agent name (not in the AgentName type), TypeScript should produce a compilation error.
     *
     * Note: TypeScript compilation errors cannot be tested at runtime, but we can verify
     * that all valid agent names work correctly.
     */
    it('should accept all valid agent names', () => {
      const validAgentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profiling_coordinator',
        'design_coordinator',
        'profile_interviewer_specialist',
        'fact_extractor_specialist',
        'profile_tailor_specialist',
        'profile_coach_specialist',
        'profile_curator_specialist',
        'job_analyst_specialist',
        'content_tailor_specialist',
        'cv_assembler_specialist',
        'design_director_specialist',
        'template_engineer_specialist',
      ];

      // All valid agent names should build prompts successfully
      validAgentNames.forEach((agentName) => {
        expect(() => buildPrompt(agentName)).not.toThrow();
        const prompt = buildPrompt(agentName);
        expect(prompt).toBeTruthy();
        expect(typeof prompt).toBe('string');
      });
    });

    it('should produce type-safe agent names', () => {
      // This test verifies that the AgentName type is properly constrained
      // TypeScript will catch any invalid agent names at compile time

      // Valid usage (should compile)
      const validName: AgentName = 'supervisor';
      expect(buildPrompt(validName)).toBeTruthy();

      // Invalid usage would cause TypeScript compilation error:
      // const invalidName: AgentName = 'invalid_agent'; // TS Error
      // buildPrompt('invalid_agent'); // TS Error
    });
  });

  describe('Property 10: Required Component Validation', () => {
    /**
     * Property 10: Required Component Validation
     * For any agent configuration, all required sections must be present.
     * If a required section is missing, TypeScript should produce a compilation error.
     */

    const allConfigs: AgentPromptConfig[] = [
      SUPERVISOR_CONFIG,
      APPLICATION_COORDINATOR_CONFIG,
      PROFILING_COORDINATOR_CONFIG,
      DESIGN_COORDINATOR_CONFIG,
      PROFILE_INTERVIEWER_SPECIALIST_CONFIG,
      FACT_EXTRACTOR_SPECIALIST_CONFIG,
      PROFILE_TAILOR_SPECIALIST_CONFIG,
      PROFILE_COACH_SPECIALIST_CONFIG,
      PROFILE_CURATOR_SPECIALIST_CONFIG,
      JOB_ANALYST_SPECIALIST_CONFIG,
      CONTENT_TAILOR_SPECIALIST_CONFIG,
      CV_ASSEMBLER_SPECIALIST_CONFIG,
      DESIGN_DIRECTOR_SPECIALIST_CONFIG,
      TEMPLATE_ENGINEER_SPECIALIST_CONFIG,
    ];

    it('should have all required sections in every agent configuration', () => {
      const requiredSections: Array<keyof AgentPromptConfig['sections']> = [
        'identity',
        'capabilities',
        'constraints',
        'domain_knowledge',
        'workflow',
        'tool_usage',
        'output_format',
        'examples',
      ];

      allConfigs.forEach((config) => {
        requiredSections.forEach((section) => {
          expect(config.sections).toHaveProperty(section);
          expect(config.sections[section]).toBeDefined();
          expect(typeof config.sections[section]).toBe('string');
        });
      });
    });

    it('should have required metadata fields in every agent configuration', () => {
      allConfigs.forEach((config) => {
        // Required metadata fields
        expect(config.name).toBeDefined();
        expect(typeof config.name).toBe('string');

        expect(config.tier).toBeDefined();
        expect(['supervisor', 'coordinator', 'specialist']).toContain(
          config.tier,
        );

        expect(config.title).toBeDefined();
        expect(typeof config.title).toBe('string');

        expect(config.purpose).toBeDefined();
        expect(typeof config.purpose).toBe('string');
      });
    });

    it('should not allow empty sections', () => {
      allConfigs.forEach((config) => {
        Object.entries(config.sections).forEach(([_sectionName, content]) => {
          expect(content.trim().length).toBeGreaterThan(0);
        });
      });
    });

    it('should enforce type safety for section content', () => {
      // This test verifies that section content must be strings
      // TypeScript will catch any non-string values at compile time

      allConfigs.forEach((config) => {
        Object.values(config.sections).forEach((section) => {
          expect(typeof section).toBe('string');
        });
      });
    });

    it('should validate agent name matches configuration', () => {
      // Verify that the agent name in the config matches the expected name
      const nameToConfigMap: Record<AgentName, AgentPromptConfig> = {
        supervisor: SUPERVISOR_CONFIG,
        application_coordinator: APPLICATION_COORDINATOR_CONFIG,
        design_coordinator: DESIGN_COORDINATOR_CONFIG,
        profiling_coordinator: PROFILING_COORDINATOR_CONFIG,
        profile_interviewer_specialist: PROFILE_INTERVIEWER_SPECIALIST_CONFIG,
        fact_extractor_specialist: FACT_EXTRACTOR_SPECIALIST_CONFIG,
        profile_tailor_specialist: PROFILE_TAILOR_SPECIALIST_CONFIG,
        profile_coach_specialist: PROFILE_COACH_SPECIALIST_CONFIG,
        profile_curator_specialist: PROFILE_CURATOR_SPECIALIST_CONFIG,
        job_analyst_specialist: JOB_ANALYST_SPECIALIST_CONFIG,
        content_tailor_specialist: CONTENT_TAILOR_SPECIALIST_CONFIG,
        cv_assembler_specialist: CV_ASSEMBLER_SPECIALIST_CONFIG,
        design_director_specialist: DESIGN_DIRECTOR_SPECIALIST_CONFIG,
        template_engineer_specialist: TEMPLATE_ENGINEER_SPECIALIST_CONFIG,
      };

      Object.entries(nameToConfigMap).forEach(([name, config]) => {
        expect(config.name).toBe(name);
      });
    });

    it('should enforce correct tier classification', () => {
      // Verify that each agent is classified in the correct tier
      expect(SUPERVISOR_CONFIG.tier).toBe('supervisor');

      expect(APPLICATION_COORDINATOR_CONFIG.tier).toBe('coordinator');
      expect(PROFILING_COORDINATOR_CONFIG.tier).toBe('coordinator');
      expect(DESIGN_COORDINATOR_CONFIG.tier).toBe('coordinator');

      expect(PROFILE_INTERVIEWER_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(FACT_EXTRACTOR_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(PROFILE_TAILOR_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(PROFILE_COACH_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(PROFILE_CURATOR_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(JOB_ANALYST_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(CONTENT_TAILOR_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(CV_ASSEMBLER_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(DESIGN_DIRECTOR_SPECIALIST_CONFIG.tier).toBe('specialist');
      expect(TEMPLATE_ENGINEER_SPECIALIST_CONFIG.tier).toBe('specialist');
    });
  });

  describe('Integration: Type Safety in Practice', () => {
    it('should build valid prompts for all configured agents', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profiling_coordinator',
        'design_coordinator',
        'profile_interviewer_specialist',
        'fact_extractor_specialist',
        'profile_tailor_specialist',
        'profile_coach_specialist',
        'profile_curator_specialist',
        'job_analyst_specialist',
        'content_tailor_specialist',
        'cv_assembler_specialist',
        'design_director_specialist',
        'template_engineer_specialist',
      ];

      agentNames.forEach((agentName) => {
        const prompt = buildPrompt(agentName);

        // Verify prompt is non-empty
        expect(prompt.length).toBeGreaterThan(0);

        // Verify prompt contains all required sections
        expect(prompt).toContain('<identity>');
        expect(prompt).toContain('<capabilities>');
        expect(prompt).toContain('<constraints>');
        expect(prompt).toContain('<domain_knowledge>');
        expect(prompt).toContain('<workflow>');
        expect(prompt).toContain('<tool_usage>');
        expect(prompt).toContain('<output_format>');
        expect(prompt).toContain('<examples>');
      });
    });
  });
});
