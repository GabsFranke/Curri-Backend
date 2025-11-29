/**
 * Property-Based Tests for Shared Component Propagation
 *
 * **Feature: unified-agent-prompt-refactor, Property 8: Shared Component Updates**
 * **Validates: Requirements 6.2**
 *
 * Tests that shared components properly propagate to all agents that use them.
 * When a shared component is modified, all agents using that component should
 * reflect the change in their generated prompts.
 */

import { buildPrompt } from '../build-prompt';
import { registerAgentConfig } from '../config-registry';
import { AgentPromptConfig, AgentName } from '../types';
import { CURRI_IDENTITY, UNIFIED_VOICE } from './identity';
import { SHARED_CONSTRAINTS } from './constraints';
import { CONVERSATIONAL_OUTPUT } from './output-format';
import { SYSTEM_CONTEXT } from './context';

describe('Shared Component Propagation (Property 8)', () => {
  // Test agent configurations that use shared components
  const testAgents: AgentPromptConfig[] = [
    {
      name: 'supervisor',
      tier: 'supervisor',
      title: 'Test Supervisor',
      purpose: 'Test supervisor purpose',
      sections: {
        identity: `${CURRI_IDENTITY}\n\n${UNIFIED_VOICE}\n\nRole: Supervisor`,
        capabilities: 'Supervisor capabilities',
        constraints: SHARED_CONSTRAINTS,
        domain_knowledge: SYSTEM_CONTEXT,
        workflow: 'Supervisor workflow',
        tool_usage: 'Supervisor tool usage',
        output_format: CONVERSATIONAL_OUTPUT,
        examples: 'Supervisor examples',
      },
    },
    {
      name: 'application_coordinator',
      tier: 'coordinator',
      title: 'Test Document Coordinator',
      purpose: 'Test coordinator purpose',
      sections: {
        identity: `${CURRI_IDENTITY}\n\n${UNIFIED_VOICE}\n\nRole: Document Coordinator`,
        capabilities: 'Coordinator capabilities',
        constraints: SHARED_CONSTRAINTS,
        domain_knowledge: SYSTEM_CONTEXT,
        workflow: 'Coordinator workflow',
        tool_usage: 'Coordinator tool usage',
        output_format: CONVERSATIONAL_OUTPUT,
        examples: 'Coordinator examples',
      },
    },
    {
      name: 'profile_interviewer_specialist',
      tier: 'specialist',
      title: 'Test Profile Interviewer Specialist',
      purpose: 'Test specialist purpose',
      sections: {
        identity: `${CURRI_IDENTITY}\n\n${UNIFIED_VOICE}\n\nRole: Profile Interviewer Specialist`,
        capabilities: 'Specialist capabilities',
        constraints: SHARED_CONSTRAINTS,
        domain_knowledge: SYSTEM_CONTEXT,
        workflow: 'Specialist workflow',
        tool_usage: 'Specialist tool usage',
        output_format: CONVERSATIONAL_OUTPUT,
        examples: 'Specialist examples',
      },
    },
  ];

  beforeEach(() => {
    // Register all test agents
    testAgents.forEach((config) => registerAgentConfig(config));
  });

  describe('Identity Component Propagation', () => {
    it('should include CURRI_IDENTITY in all agent prompts', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profile_interviewer_specialist',
      ];

      agentNames.forEach((agentName) => {
        const prompt = buildPrompt(agentName);
        expect(prompt).toContain(CURRI_IDENTITY);
      });
    });

    it('should include UNIFIED_VOICE in all agent prompts', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profile_interviewer_specialist',
      ];

      agentNames.forEach((agentName) => {
        const prompt = buildPrompt(agentName);
        expect(prompt).toContain(UNIFIED_VOICE);
      });
    });
  });

  describe('Constraints Component Propagation', () => {
    it('should include SHARED_CONSTRAINTS in all agent prompts', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profile_interviewer_specialist',
      ];

      agentNames.forEach((agentName) => {
        const prompt = buildPrompt(agentName);
        expect(prompt).toContain('Never expose internal architecture to users');
        expect(prompt).toContain(
          'Never mention routing, specialists, or coordinators',
        );
        expect(prompt).toContain('Never make changes without user approval');
      });
    });
  });

  describe('Output Format Component Propagation', () => {
    it('should include CONVERSATIONAL_OUTPUT in all agent prompts', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profile_interviewer_specialist',
      ];

      agentNames.forEach((agentName) => {
        const prompt = buildPrompt(agentName);
        expect(prompt).toContain('Respond in natural, conversational language');
        expect(prompt).toContain('Be concise and clear');
        expect(prompt).toContain('Use bullet points for lists');
      });
    });
  });

  describe('Context Component Propagation', () => {
    it('should include SYSTEM_CONTEXT in all agent prompts', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profile_interviewer_specialist',
      ];

      agentNames.forEach((agentName) => {
        const prompt = buildPrompt(agentName);
        expect(prompt).toContain('Platform Overview');
        expect(prompt).toContain(
          'AI-powered CV builder platform that helps job seekers',
        );
        expect(prompt).toContain('Available Data');
        expect(prompt).toContain('Subscription Tiers');
      });
    });
  });

  describe('Component Update Propagation', () => {
    it('should reflect changes when shared components are updated', () => {
      // This test demonstrates that if we modify a shared component,
      // all agents using it will reflect the change when their prompts
      // are rebuilt.

      // Create a new shared component value
      const updatedIdentity = 'You are Curri v2.0, an enhanced AI assistant.';

      // Create new configurations with the updated component
      const updatedAgents: AgentPromptConfig[] = [
        {
          name: 'supervisor',
          tier: 'supervisor',
          title: 'Updated Supervisor',
          purpose: 'Updated purpose',
          sections: {
            identity: `${updatedIdentity}\n\nRole: Supervisor`,
            capabilities: 'Capabilities',
            constraints: SHARED_CONSTRAINTS,
            domain_knowledge: SYSTEM_CONTEXT,
            workflow: 'Workflow',
            tool_usage: 'Tool usage',
            output_format: CONVERSATIONAL_OUTPUT,
            examples: 'Examples',
          },
        },
        {
          name: 'application_coordinator',
          tier: 'coordinator',
          title: 'Updated Coordinator',
          purpose: 'Updated purpose',
          sections: {
            identity: `${updatedIdentity}\n\nRole: Coordinator`,
            capabilities: 'Capabilities',
            constraints: SHARED_CONSTRAINTS,
            domain_knowledge: SYSTEM_CONTEXT,
            workflow: 'Workflow',
            tool_usage: 'Tool usage',
            output_format: CONVERSATIONAL_OUTPUT,
            examples: 'Examples',
          },
        },
      ];

      // Register updated configurations
      updatedAgents.forEach((config) => registerAgentConfig(config));

      // Verify both agents now use the updated identity
      const supervisorPrompt = buildPrompt('supervisor');
      const coordinatorPrompt = buildPrompt('application_coordinator');

      expect(supervisorPrompt).toContain(updatedIdentity);
      expect(coordinatorPrompt).toContain(updatedIdentity);

      // Verify they both still contain other shared components
      expect(supervisorPrompt).toContain('Never expose internal architecture');
      expect(coordinatorPrompt).toContain('Never expose internal architecture');
    });
  });

  describe('Shared Component Consistency', () => {
    it('should use identical shared component content across all agents', () => {
      const agentNames: AgentName[] = [
        'supervisor',
        'application_coordinator',
        'profile_interviewer_specialist',
      ];

      // Extract the constraints section from each prompt
      const prompts = agentNames.map((name) => buildPrompt(name));

      // All prompts should contain the exact same shared constraints text
      prompts.forEach((prompt) => {
        expect(prompt).toContain(SHARED_CONSTRAINTS);
      });

      // Verify the shared constraints appear identically in all prompts
      const constraintsPattern = /Never expose internal architecture to users/;
      prompts.forEach((prompt) => {
        expect(prompt).toMatch(constraintsPattern);
      });
    });

    it('should maintain shared component integrity across different tiers', () => {
      // Test that shared components work consistently across supervisor,
      // coordinator, and specialist tiers

      const supervisorPrompt = buildPrompt('supervisor');
      const coordinatorPrompt = buildPrompt('application_coordinator');
      const specialistPrompt = buildPrompt('profile_interviewer_specialist');

      // All three tiers should have the same shared identity
      [supervisorPrompt, coordinatorPrompt, specialistPrompt].forEach(
        (prompt) => {
          expect(prompt).toContain(CURRI_IDENTITY);
          expect(prompt).toContain(UNIFIED_VOICE);
        },
      );

      // All three tiers should have the same shared constraints
      [supervisorPrompt, coordinatorPrompt, specialistPrompt].forEach(
        (prompt) => {
          expect(prompt).toContain('Never expose internal architecture');
          expect(prompt).toContain('Never make changes without user approval');
        },
      );

      // All three tiers should have the same output format guidelines
      [supervisorPrompt, coordinatorPrompt, specialistPrompt].forEach(
        (prompt) => {
          expect(prompt).toContain(
            'Respond in natural, conversational language',
          );
        },
      );
    });
  });

  describe('Component Composition', () => {
    it('should compose multiple shared components correctly', () => {
      const prompt = buildPrompt('supervisor');

      // Verify all shared components are present
      expect(prompt).toContain(CURRI_IDENTITY);
      expect(prompt).toContain(UNIFIED_VOICE);
      expect(prompt).toContain('Never expose internal architecture');
      expect(prompt).toContain('Respond in natural, conversational language');
      expect(prompt).toContain('Platform Overview');

      // Verify they appear in the correct sections
      const identitySection = prompt.match(
        /<identity>([\s\S]*?)<\/identity>/,
      )?.[1];
      const constraintsSection = prompt.match(
        /<constraints>([\s\S]*?)<\/constraints>/,
      )?.[1];
      const outputFormatSection = prompt.match(
        /<output_format>([\s\S]*?)<\/output_format>/,
      )?.[1];
      const contextSection = prompt.match(
        /<context>([\s\S]*?)<\/context>/,
      )?.[1];

      expect(identitySection).toContain(CURRI_IDENTITY);
      expect(identitySection).toContain(UNIFIED_VOICE);
      expect(constraintsSection).toContain(
        'Never expose internal architecture',
      );
      expect(outputFormatSection).toContain(
        'Respond in natural, conversational language',
      );
      expect(contextSection).toContain('Platform Overview');
    });
  });
});
