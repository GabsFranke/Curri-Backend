/**
 * Property-Based Tests for Supervisor Prompt Structure
 *
 * Tests Properties 1 and 2 for the supervisor agent:
 * - Property 1: XML Structure Consistency
 * - Property 2: Section Ordering Consistency
 *
 * Validates: Requirements 1.2, 1.4, 4.1, 4.5
 */

import { buildPrompt } from '../build-prompt';

describe('Supervisor Prompt Structure Properties', () => {
  describe('Property 1: XML Structure Consistency', () => {
    /**
     * Property 1: XML Structure Consistency
     *
     * For the supervisor agent, calling buildPrompt should return a string
     * containing all required XML tags in the correct structure.
     *
     * Validates: Requirements 1.2, 4.1
     */
    it('should contain all required XML tags with proper opening and closing', () => {
      const prompt = buildPrompt('supervisor');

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
      const prompt = buildPrompt('supervisor');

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
      const prompt = buildPrompt('supervisor');

      // Check for common XML malformations
      expect(prompt).not.toMatch(/<[^>]*<[^>]*>/); // No nested angle brackets
      expect(prompt).not.toMatch(/<\/[^>]*<[^>]*>/); // No malformed closing tags
      expect(prompt).not.toMatch(/<[^>]*\/>/); // No self-closing tags (we use full tags)
    });
  });

  describe('Property 2: Section Ordering Consistency', () => {
    /**
     * Property 2: Section Ordering Consistency
     *
     * For the supervisor agent, the generated prompt should have sections
     * in the order: identity → capabilities → constraints → context →
     * workflow → tool_usage → output_format → examples.
     *
     * Validates: Requirements 1.4, 4.5
     */
    it('should maintain correct section order', () => {
      const prompt = buildPrompt('supervisor');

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
      const prompt = buildPrompt('supervisor');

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
      const prompt = buildPrompt('supervisor');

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

    it('should maintain consistent section spacing', () => {
      const prompt = buildPrompt('supervisor');

      // Check that sections are separated by newlines
      const sections = [
        '</identity>',
        '</capabilities>',
        '</constraints>',
        '</context>',
        '</workflow>',
        '</tool_usage>',
        '</output_format>',
      ];

      sections.forEach((closingTag, index) => {
        if (index < sections.length - 1) {
          const closingIndex = prompt.indexOf(closingTag);
          const nextSection = prompt.substring(closingIndex);
          const nextOpeningTag = nextSection.match(/<[a-z_]+>/);

          // There should be whitespace between sections
          if (nextOpeningTag) {
            const whitespace = nextSection.substring(
              closingTag.length,
              nextOpeningTag.index!,
            );
            expect(whitespace.trim()).toBe('');
            expect(whitespace.length).toBeGreaterThan(0);
          }
        }
      });
    });
  });

  describe('Supervisor-Specific Content Validation', () => {
    it('should include supervisor-specific identity', () => {
      const prompt = buildPrompt('supervisor');

      // Check for Curri identity
      expect(prompt).toContain('Curri');

      // Check for unified voice principle
      expect(prompt).toContain('unified assistant');
    });

    it('should include shared constraints', () => {
      const prompt = buildPrompt('supervisor');

      // Check for shared constraints
      expect(prompt).toContain('Never expose internal architecture');
      expect(prompt).toContain('Never mention routing');
    });

    it('should include conversational output format', () => {
      const prompt = buildPrompt('supervisor');

      // Check for conversational output guidelines
      expect(prompt).toContain('conversational');
      expect(prompt).toContain('concise');
    });

    it('should include system context', () => {
      const prompt = buildPrompt('supervisor');

      // Check for system context
      expect(prompt).toContain('CV builder');
      expect(prompt).toContain('profile data');
    });

    it('should include coordinator information', () => {
      const prompt = buildPrompt('supervisor');

      // Check for coordinator references
      expect(prompt).toContain('Document Coordinator');
      expect(prompt).toContain('Profiling Coordinator');
    });

    it('should include workflow steps', () => {
      const prompt = buildPrompt('supervisor');

      // Check for workflow structure
      expect(prompt).toContain('Step 1');
      expect(prompt).toContain('Step 2');
      expect(prompt).toContain('Step 3');
    });

    it('should include concrete examples', () => {
      const prompt = buildPrompt('supervisor');

      // Check for example sections
      expect(prompt).toContain('Example 1');
      expect(prompt).toContain('Example 2');
      expect(prompt).toContain('Example 3');
    });
  });

  describe('Markdown Formatting', () => {
    it('should contain Markdown headers in sections', () => {
      const prompt = buildPrompt('supervisor');

      // Check for Markdown headers (# or ##)
      expect(prompt).toMatch(/#{1,3}\s+\w+/);

      // Check for specific section headers
      expect(prompt).toContain('# Capabilities');
      expect(prompt).toContain('# Constraints');
      expect(prompt).toContain('# Workflow');
      expect(prompt).toContain('# Tool Usage');
      expect(prompt).toContain('# Output Format');
      expect(prompt).toContain('# Examples');
    });

    it('should contain Markdown lists', () => {
      const prompt = buildPrompt('supervisor');

      // Check for bullet points or numbered lists
      expect(prompt).toMatch(/^[\s]*[-*]\s+/m);
    });

    it('should contain Markdown formatting elements', () => {
      const prompt = buildPrompt('supervisor');

      // Check for various Markdown elements
      const hasHeaders = /#{1,3}\s+/.test(prompt);
      const hasLists = /^[\s]*[-*]\s+/m.test(prompt);
      const hasNumberedLists = /^\d+\.\s+/m.test(prompt);

      // At least one type of Markdown formatting should be present
      expect(hasHeaders || hasLists || hasNumberedLists).toBe(true);
    });
  });
});
