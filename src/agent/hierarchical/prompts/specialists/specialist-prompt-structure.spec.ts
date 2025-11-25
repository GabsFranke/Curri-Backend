/**
 * Property-Based Tests for Specialist Prompt Structure
 *
 * Tests Properties 1, 2, 3, 5, 6, and 7 for specialist agents:
 * - Property 1: XML Structure Consistency
 * - Property 2: Section Ordering Consistency
 * - Property 3: Component Composition
 * - Property 5: Markdown Formatting
 * - Property 6: Skeleton Completeness
 * - Property 7: Documentation Comments
 *
 * Validates: Requirements 1.2, 1.3, 1.4, 2.5, 4.1, 4.5, 5.4, 5.5, 6.3
 *
 * Feature: unified-agent-prompt-refactor, Property 1: XML Structure Consistency
 * Feature: unified-agent-prompt-refactor, Property 2: Section Ordering Consistency
 * Feature: unified-agent-prompt-refactor, Property 3: Component Composition
 * Feature: unified-agent-prompt-refactor, Property 5: Markdown Formatting
 * Feature: unified-agent-prompt-refactor, Property 6: Skeleton Completeness
 * Feature: unified-agent-prompt-refactor, Property 7: Documentation Comments
 */

import { buildPrompt } from '../build-prompt';
import { AgentName } from '../types';

describe('Specialist Prompt Structure Properties', () => {
  // Test all specialist agents (new domain-based specialists)
  const specialistAgents: AgentName[] = [
    'profile_interviewer_specialist',
    'fact_extractor_specialist',
    'profile_curator_specialist',
    'job_analyst_specialist',
    'content_tailor_specialist',
    'cv_assembler_specialist',
    'layout_engineer_specialist',
    'style_stylist_specialist',
  ];

  describe('Property 1: XML Structure Consistency', () => {
    /**
     * Property 1: XML Structure Consistency
     *
     * For any specialist agent, calling buildPrompt should return a string
     * containing all required XML tags in the correct structure.
     *
     * Validates: Requirements 1.2, 4.1
     */
    specialistAgents.forEach((agentName) => {
      describe(`${agentName}`, () => {
        it('should contain all required XML tags with proper opening and closing', () => {
          const prompt = buildPrompt(agentName);

          // Define all required XML tags
          const requiredTags = [
            'identity',
            'capabilities',
            'constraints',
            'context',
            'workflow',
            'tool_usage',
            'output_format',
            'examples',
          ];

          // Verify each tag has both opening and closing tags
          requiredTags.forEach((tag) => {
            const openingTag = `<${tag}>`;
            const closingTag = `</${tag}>`;

            expect(prompt).toContain(openingTag);
            expect(prompt).toContain(closingTag);

            // Verify the closing tag comes after the opening tag
            const openingIndex = prompt.indexOf(openingTag);
            const closingIndex = prompt.indexOf(closingTag);
            expect(closingIndex).toBeGreaterThan(openingIndex);
          });
        });

        it('should have properly nested XML structure', () => {
          const prompt = buildPrompt(agentName);

          // Check that tags are properly closed before the next tag opens
          const tagPattern =
            /<(identity|capabilities|constraints|context|workflow|tool_usage|output_format|examples)>[\s\S]*?<\/\1>/g;
          const matches = prompt.match(tagPattern);

          expect(matches).toBeTruthy();
          expect(matches!.length).toBeGreaterThan(0);

          // Verify no overlapping tags
          const tags = [
            'identity',
            'capabilities',
            'constraints',
            'context',
            'workflow',
            'tool_usage',
            'output_format',
            'examples',
          ];

          for (let i = 0; i < tags.length - 1; i++) {
            const currentCloseIndex = prompt.indexOf(`</${tags[i]}>`);
            const nextOpenIndex = prompt.indexOf(`<${tags[i + 1]}>`);

            // If both tags exist, closing should come before next opening
            if (currentCloseIndex !== -1 && nextOpenIndex !== -1) {
              expect(currentCloseIndex).toBeLessThan(nextOpenIndex);
            }
          }
        });

        it('should not have malformed XML tags', () => {
          const prompt = buildPrompt(agentName);

          // Check for common XML malformations
          expect(prompt).not.toMatch(/<[^>]*<[^>]*>/); // No nested angle brackets
          expect(prompt).not.toMatch(/<\/[^>]*<[^>]*>/); // No malformed closing tags
          expect(prompt).not.toMatch(/<[^>]*\/>/); // No self-closing tags (we use full tags)
        });
      });
    });
  });

  describe('Property 2: Section Ordering Consistency', () => {
    /**
     * Property 2: Section Ordering Consistency
     *
     * For any specialist agent, the generated prompt should have sections
     * in the order: identity → capabilities → constraints → context →
     * workflow → tool_usage → output_format → examples.
     *
     * Validates: Requirements 1.4, 4.5
     */
    specialistAgents.forEach((agentName) => {
      describe(`${agentName}`, () => {
        it('should maintain correct section order', () => {
          const prompt = buildPrompt(agentName);

          // Get the index of each section's opening tag
          const identityIndex = prompt.indexOf('<identity>');
          const capabilitiesIndex = prompt.indexOf('<capabilities>');
          const constraintsIndex = prompt.indexOf('<constraints>');
          const contextIndex = prompt.indexOf('<context>');
          const workflowIndex = prompt.indexOf('<workflow>');
          const toolUsageIndex = prompt.indexOf('<tool_usage>');
          const outputFormatIndex = prompt.indexOf('<output_format>');
          const examplesIndex = prompt.indexOf('<examples>');

          // Verify all sections exist
          expect(identityIndex).toBeGreaterThanOrEqual(0);
          expect(capabilitiesIndex).toBeGreaterThanOrEqual(0);
          expect(constraintsIndex).toBeGreaterThanOrEqual(0);
          expect(contextIndex).toBeGreaterThanOrEqual(0);
          expect(workflowIndex).toBeGreaterThanOrEqual(0);
          expect(toolUsageIndex).toBeGreaterThanOrEqual(0);
          expect(outputFormatIndex).toBeGreaterThanOrEqual(0);
          expect(examplesIndex).toBeGreaterThanOrEqual(0);

          // Verify correct ordering
          expect(identityIndex).toBeLessThan(capabilitiesIndex);
          expect(capabilitiesIndex).toBeLessThan(constraintsIndex);
          expect(constraintsIndex).toBeLessThan(contextIndex);
          expect(contextIndex).toBeLessThan(workflowIndex);
          expect(workflowIndex).toBeLessThan(toolUsageIndex);
          expect(toolUsageIndex).toBeLessThan(outputFormatIndex);
          expect(outputFormatIndex).toBeLessThan(examplesIndex);
        });

        it('should have identity as the first section', () => {
          const prompt = buildPrompt(agentName);

          const identityIndex = prompt.indexOf('<identity>');
          const otherTags = [
            '<capabilities>',
            '<constraints>',
            '<context>',
            '<workflow>',
            '<tool_usage>',
            '<output_format>',
            '<examples>',
          ];

          otherTags.forEach((tag) => {
            const tagIndex = prompt.indexOf(tag);
            if (tagIndex !== -1) {
              expect(identityIndex).toBeLessThan(tagIndex);
            }
          });
        });

        it('should have examples as the last section', () => {
          const prompt = buildPrompt(agentName);

          const examplesIndex = prompt.indexOf('<examples>');
          const otherTags = [
            '<identity>',
            '<capabilities>',
            '<constraints>',
            '<context>',
            '<workflow>',
            '<tool_usage>',
            '<output_format>',
          ];

          otherTags.forEach((tag) => {
            const tagIndex = prompt.indexOf(tag);
            if (tagIndex !== -1) {
              expect(examplesIndex).toBeGreaterThan(tagIndex);
            }
          });
        });
      });
    });
  });

  describe('Property 3: Component Composition', () => {
    /**
     * Property 3: Component Composition
     *
     * For any specialist agent, the generated prompt should include content
     * from shared components (verifiable by checking for shared component
     * markers or content).
     *
     * Validates: Requirements 2.5, 6.3
     */
    specialistAgents.forEach((agentName) => {
      describe(`${agentName}`, () => {
        it('should include shared identity components', () => {
          const prompt = buildPrompt(agentName);

          // Check for Curri identity
          expect(prompt).toContain('Curri');

          // Check for unified voice principle
          expect(prompt).toContain('unified assistant');
        });

        it('should include shared constraints', () => {
          const prompt = buildPrompt(agentName);

          // Check for shared constraints
          expect(prompt).toContain('Never expose internal architecture');
          expect(prompt).toContain('Never mention routing');
        });

        it('should include specialist-specific workflow', () => {
          const prompt = buildPrompt(agentName);

          // Check for specialist workflow pattern
          expect(prompt).toContain('Review your assigned todo');
          expect(prompt).toContain('Execute the task');
          expect(prompt).toContain('Mark todo completed');
          expect(prompt).toContain('route_to(__end__)');
        });

        it('should include specialist-specific capabilities', () => {
          const prompt = buildPrompt(agentName);

          // Check for specialist capabilities
          expect(prompt).toContain('Task Execution');
          expect(prompt).toContain('Tool Usage');
          expect(prompt).toContain('Communication');
          expect(prompt).toContain('Todo Management');
        });

        it('should include todo management instructions', () => {
          const prompt = buildPrompt(agentName);

          // Check for todo management details
          expect(prompt).toContain('todo_write');
          expect(prompt).toContain('completed');
        });

        it('should include conversational output format', () => {
          const prompt = buildPrompt(agentName);

          // Check for conversational output guidelines
          expect(prompt).toContain('conversational');
          expect(prompt).toContain('concise');
        });
      });
    });
  });

  describe('Property 5: Markdown Formatting', () => {
    /**
     * Property 5: Markdown Formatting
     *
     * For any specialist agent, the content within each XML section should
     * contain Markdown formatting elements (headers, lists, or other
     * Markdown syntax).
     *
     * Validates: Requirements 1.3
     */
    specialistAgents.forEach((agentName) => {
      describe(`${agentName}`, () => {
        it('should contain Markdown headers in sections', () => {
          const prompt = buildPrompt(agentName);

          // Check for Markdown headers (# or ##)
          expect(prompt).toMatch(/#{1,3}\s+\w+/);
        });

        it('should contain Markdown lists', () => {
          const prompt = buildPrompt(agentName);

          // Check for bullet points or numbered lists
          expect(prompt).toMatch(/^[\s]*[-*]\s+/m);
        });

        it('should contain Markdown formatting elements', () => {
          const prompt = buildPrompt(agentName);

          // Check for various Markdown elements
          const hasHeaders = /#{1,3}\s+/.test(prompt);
          const hasLists = /^[\s]*[-*]\s+/m.test(prompt);
          const hasNumberedLists = /^\d+\.\s+/m.test(prompt);

          // At least one type of Markdown formatting should be present
          expect(hasHeaders || hasLists || hasNumberedLists).toBe(true);
        });

        it('should use proper Markdown heading hierarchy', () => {
          const prompt = buildPrompt(agentName);

          // Check that main section headers use # (h1)
          expect(prompt).toMatch(
            /^# (Capabilities|Constraints|Workflow|Tool Usage|Output Format|Examples)/m,
          );

          // Check for subsection headers (## or ###)
          expect(prompt).toMatch(/^##\s+/m);
        });
      });
    });
  });

  describe('Property 6: Skeleton Completeness', () => {
    /**
     * Property 6: Skeleton Completeness
     *
     * For any specialist agent, the generated prompt should include all
     * required sections with at least placeholder content (no empty sections).
     *
     * Validates: Requirements 5.4
     */
    specialistAgents.forEach((agentName) => {
      describe(`${agentName}`, () => {
        it('should have non-empty content in all sections', () => {
          const prompt = buildPrompt(agentName);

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
            const openingTag = `<${section}>`;
            const closingTag = `</${section}>`;

            const openingIndex = prompt.indexOf(openingTag);
            const closingIndex = prompt.indexOf(closingTag);

            expect(openingIndex).toBeGreaterThanOrEqual(0);
            expect(closingIndex).toBeGreaterThan(openingIndex);

            // Extract content between tags
            const content = prompt.substring(
              openingIndex + openingTag.length,
              closingIndex,
            );

            // Content should not be empty or just whitespace
            expect(content.trim().length).toBeGreaterThan(0);

            // Content should have substantial text (more than just a header)
            expect(content.trim().length).toBeGreaterThan(10);
          });
        });

        it('should have meaningful content in identity section', () => {
          const prompt = buildPrompt(agentName);

          const identityStart = prompt.indexOf('<identity>');
          const identityEnd = prompt.indexOf('</identity>');
          const identityContent = prompt.substring(identityStart, identityEnd);

          // Should mention the specialist role
          expect(identityContent).toContain('Specialist');

          // Should have role description
          expect(identityContent).toContain('Your Role');
        });

        it('should have meaningful content in capabilities section', () => {
          const prompt = buildPrompt(agentName);

          const capabilitiesStart = prompt.indexOf('<capabilities>');
          const capabilitiesEnd = prompt.indexOf('</capabilities>');
          const capabilitiesContent = prompt.substring(
            capabilitiesStart,
            capabilitiesEnd,
          );

          // Should list capabilities
          expect(capabilitiesContent).toMatch(/[-*]\s+/);

          // Should have specific capabilities section
          expect(capabilitiesContent).toContain('Specific Capabilities');
        });

        it('should have meaningful content in workflow section', () => {
          const prompt = buildPrompt(agentName);

          const workflowStart = prompt.indexOf('<workflow>');
          const workflowEnd = prompt.indexOf('</workflow>');
          const workflowContent = prompt.substring(workflowStart, workflowEnd);

          // Should have numbered steps
          expect(workflowContent).toMatch(/\d+\.\s+/);

          // Should mention todo completion
          expect(workflowContent).toContain('todo');
        });
      });
    });
  });

  describe('Property 7: Documentation Comments', () => {
    /**
     * Property 7: Documentation Comments
     *
     * For any specialist agent configuration file, the section definitions
     * should include comments explaining what content belongs in each section.
     *
     * Validates: Requirements 5.5
     *
     * Note: This property tests the source files, not the generated prompts.
     */
    specialistAgents.forEach((agentName) => {
      describe(`${agentName}`, () => {
        it('should have TODO comments in section files', () => {
          const prompt = buildPrompt(agentName);

          // Check for TODO comments (these are included in the skeleton)
          expect(prompt).toContain('TODO');
        });

        it('should have HTML comment markers for guidance', () => {
          const prompt = buildPrompt(agentName);

          // Check for HTML comment markers
          expect(prompt).toContain('<!--');
          expect(prompt).toContain('-->');
        });

        it('should have explanatory comments in multiple sections', () => {
          const prompt = buildPrompt(agentName);

          // Count TODO occurrences (should be in multiple sections)
          const todoMatches = prompt.match(/TODO/g);
          expect(todoMatches).toBeTruthy();
          expect(todoMatches!.length).toBeGreaterThan(3);
        });
      });
    });
  });

  describe('Specialist-Specific Content Validation', () => {
    describe('profile_interviewer_specialist', () => {
      it('should include ProfileInterviewer specialist identity', () => {
        const prompt = buildPrompt('profile_interviewer_specialist');
        expect(prompt).toContain('ProfileInterviewer');
      });

      it('should reference conversational questioning', () => {
        const prompt = buildPrompt('profile_interviewer_specialist');
        expect(prompt).toContain('question');
      });
    });

    describe('fact_extractor_specialist', () => {
      it('should include FactExtractor specialist identity', () => {
        const prompt = buildPrompt('fact_extractor_specialist');
        expect(prompt).toContain('FactExtractor');
      });

      it('should reference metadata extraction', () => {
        const prompt = buildPrompt('fact_extractor_specialist');
        expect(prompt).toContain('extract');
      });
    });

    describe('profile_curator_specialist', () => {
      it('should include ProfileCurator specialist identity', () => {
        const prompt = buildPrompt('profile_curator_specialist');
        expect(prompt).toContain('ProfileCurator');
      });

      it('should reference profile management', () => {
        const prompt = buildPrompt('profile_curator_specialist');
        expect(prompt).toContain('profile');
      });
    });

    describe('job_analyst_specialist', () => {
      it('should include JobAnalyst specialist identity', () => {
        const prompt = buildPrompt('job_analyst_specialist');
        expect(prompt).toContain('JobAnalyst');
      });

      it('should reference job analysis', () => {
        const prompt = buildPrompt('job_analyst_specialist');
        expect(prompt).toContain('job');
      });
    });

    describe('content_tailor_specialist', () => {
      it('should include ContentTailor specialist identity', () => {
        const prompt = buildPrompt('content_tailor_specialist');
        expect(prompt).toContain('ContentTailor');
      });

      it('should reference content tailoring', () => {
        const prompt = buildPrompt('content_tailor_specialist');
        expect(prompt).toContain('content');
      });
    });

    describe('cv_assembler_specialist', () => {
      it('should include CvAssembler specialist identity', () => {
        const prompt = buildPrompt('cv_assembler_specialist');
        expect(prompt).toContain('CvAssembler');
      });

      it('should reference CV assembly', () => {
        const prompt = buildPrompt('cv_assembler_specialist');
        expect(prompt).toContain('CV');
      });
    });

    describe('layout_engineer_specialist', () => {
      it('should include LayoutEngineer specialist identity', () => {
        const prompt = buildPrompt('layout_engineer_specialist');
        expect(prompt).toContain('LayoutEngineer');
      });

      it('should reference layout management', () => {
        const prompt = buildPrompt('layout_engineer_specialist');
        expect(prompt).toContain('layout');
      });
    });

    describe('style_stylist_specialist', () => {
      it('should include StyleStylist specialist identity', () => {
        const prompt = buildPrompt('style_stylist_specialist');
        expect(prompt).toContain('StyleStylist');
      });

      it('should reference styling', () => {
        const prompt = buildPrompt('style_stylist_specialist');
        expect(prompt).toContain('style');
      });
    });
  });
});
