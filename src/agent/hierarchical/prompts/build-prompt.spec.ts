/**
 * Unit tests for buildPrompt infrastructure
 *
 * Tests the main buildPrompt() function and configuration loading.
 * This validates Property 4: Configuration Loading
 */

import { buildPrompt } from './build-prompt';
import {
  registerAgentConfig,
  getAgentConfig,
  getRegisteredAgents,
} from './config-registry';
import { AgentPromptConfig, AgentName } from './types';

describe('buildPrompt Infrastructure', () => {
  // Sample test configuration
  const testConfig: AgentPromptConfig = {
    name: 'supervisor',
    tier: 'supervisor',
    title: 'Test Supervisor',
    purpose: 'Test purpose',
    sections: {
      identity: 'Test identity content',
      capabilities: 'Test capabilities content',
      constraints: 'Test constraints content',
      context: 'Test context content',
      workflow: 'Test workflow content',
      tool_usage: 'Test tool usage content',
      output_format: 'Test output format content',
      examples: 'Test examples content',
    },
  };

  beforeEach(() => {
    // Register test configuration
    registerAgentConfig(testConfig);
  });

  describe('Configuration Loading (Property 4)', () => {
    it('should successfully load agent configuration', () => {
      const config = getAgentConfig('supervisor');
      expect(config).toBeDefined();
      expect(config.name).toBe('supervisor');
      expect(config.tier).toBe('supervisor');
    });

    it('should throw error for non-existent agent', () => {
      expect(() => {
        getAgentConfig('non_existent_agent' as AgentName);
      }).toThrow();
    });

    it('should return non-empty prompt for valid agent', () => {
      const prompt = buildPrompt('supervisor');
      expect(prompt).toBeDefined();
      expect(prompt.length).toBeGreaterThan(0);
      expect(typeof prompt).toBe('string');
    });

    it('should include all section content in the prompt', () => {
      const prompt = buildPrompt('supervisor');

      // Check that all section content is present
      expect(prompt).toContain('Test identity content');
      expect(prompt).toContain('Test capabilities content');
      expect(prompt).toContain('Test constraints content');
      expect(prompt).toContain('Test context content');
      expect(prompt).toContain('Test workflow content');
      expect(prompt).toContain('Test tool usage content');
      expect(prompt).toContain('Test output format content');
      expect(prompt).toContain('Test examples content');
    });

    it('should wrap sections in XML tags', () => {
      const prompt = buildPrompt('supervisor');

      // Check for XML structure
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

    it('should include Markdown headers in sections', () => {
      const prompt = buildPrompt('supervisor');

      // Check for Markdown headers
      expect(prompt).toContain('# Identity');
      expect(prompt).toContain('# Capabilities');
      expect(prompt).toContain('# Constraints');
      expect(prompt).toContain('# Context');
      expect(prompt).toContain('# Workflow');
      expect(prompt).toContain('# Tool Usage');
      expect(prompt).toContain('# Output Format');
      expect(prompt).toContain('# Examples');
    });
  });

  describe('Configuration Registry', () => {
    it('should register agent configurations', () => {
      const agents = getRegisteredAgents();
      expect(agents).toContain('supervisor');
    });

    it('should retrieve registered configuration', () => {
      const config = getAgentConfig('supervisor');
      expect(config).toEqual(testConfig);
    });

    it('should handle multiple agent registrations', () => {
      const coordinatorConfig: AgentPromptConfig = {
        name: 'application_coordinator',
        tier: 'coordinator',
        title: 'Test Coordinator',
        purpose: 'Test purpose',
        sections: {
          identity: 'Coordinator identity',
          capabilities: 'Coordinator capabilities',
          constraints: 'Coordinator constraints',
          context: 'Coordinator context',
          workflow: 'Coordinator workflow',
          tool_usage: 'Coordinator tool usage',
          output_format: 'Coordinator output format',
          examples: 'Coordinator examples',
        },
      };

      registerAgentConfig(coordinatorConfig);

      const agents = getRegisteredAgents();
      expect(agents).toContain('supervisor');
      expect(agents).toContain('application_coordinator');

      const supervisorPrompt = buildPrompt('supervisor');
      const coordinatorPrompt = buildPrompt('application_coordinator');

      expect(supervisorPrompt).toContain('Test identity content');
      expect(coordinatorPrompt).toContain('Coordinator identity');
    });
  });

  describe('Error Handling', () => {
    it('should provide helpful error message for missing configuration', () => {
      expect(() => {
        getAgentConfig('non_existent_agent' as AgentName);
      }).toThrow(/Agent configuration not found/);
    });

    it('should list available agents in error message', () => {
      try {
        getAgentConfig('non_existent' as AgentName);
        fail('Should have thrown an error');
      } catch (error) {
        expect(error.message).toContain('Available agents:');
        expect(error.message).toContain('supervisor');
      }
    });
  });

  describe('Prompt Structure', () => {
    it('should maintain section order', () => {
      const prompt = buildPrompt('supervisor');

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

    it('should handle empty sections gracefully', () => {
      const configWithEmptySections: AgentPromptConfig = {
        name: 'profile_analysis_specialist',
        tier: 'specialist',
        title: 'Test Specialist',
        purpose: 'Test purpose',
        sections: {
          identity: 'Identity content',
          capabilities: '',
          constraints: 'Constraints content',
          context: '',
          workflow: 'Workflow content',
          tool_usage: '',
          output_format: '',
          examples: 'Examples content',
        },
      };

      registerAgentConfig(configWithEmptySections);
      const prompt = buildPrompt('profile_analysis_specialist');

      // Should include non-empty sections
      expect(prompt).toContain('<identity>');
      expect(prompt).toContain('Identity content');
      expect(prompt).toContain('<constraints>');
      expect(prompt).toContain('Constraints content');
      expect(prompt).toContain('<workflow>');
      expect(prompt).toContain('Workflow content');
      expect(prompt).toContain('<examples>');
      expect(prompt).toContain('Examples content');

      // Should not include empty sections
      expect(prompt).not.toContain('<capabilities>');
      expect(prompt).not.toContain('<context>');
      expect(prompt).not.toContain('<tool_usage>');
      expect(prompt).not.toContain('<output_format>');
    });
  });
});
