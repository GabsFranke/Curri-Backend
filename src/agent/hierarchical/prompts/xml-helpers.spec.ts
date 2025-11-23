/**
 * Unit tests for XML helper functions
 *
 * Tests the XML tag wrapping and section composition utilities.
 */

import { wrapInTag, createSection, wrapInXML } from './xml-helpers';

describe('XML Helper Functions', () => {
  describe('wrapInTag', () => {
    it('should wrap content in XML tags', () => {
      const result = wrapInTag('test', 'content');
      expect(result).toBe('<test>\ncontent\n</test>');
    });

    it('should handle empty content', () => {
      const result = wrapInTag('test', '');
      expect(result).toBe('<test>\n\n</test>');
    });

    it('should handle multi-line content', () => {
      const content = 'line 1\nline 2\nline 3';
      const result = wrapInTag('test', content);
      expect(result).toBe('<test>\nline 1\nline 2\nline 3\n</test>');
    });

    it('should handle content with special characters', () => {
      const content = 'Content with <brackets> and & symbols';
      const result = wrapInTag('test', content);
      expect(result).toBe(
        '<test>\nContent with <brackets> and & symbols\n</test>',
      );
    });
  });

  describe('createSection', () => {
    it('should create a section with XML tags and Markdown header', () => {
      const result = createSection('identity', 'Identity', 'You are Curri');
      expect(result).toBe(
        '<identity>\n# Identity\n\nYou are Curri\n</identity>',
      );
    });

    it('should handle empty content', () => {
      const result = createSection('test', 'Test', '');
      expect(result).toBe('<test>\n# Test\n\n\n</test>');
    });

    it('should handle multi-line content', () => {
      const content = 'Line 1\nLine 2\nLine 3';
      const result = createSection('test', 'Test', content);
      expect(result).toBe(
        '<test>\n# Test\n\nLine 1\nLine 2\nLine 3\n</test>',
      );
    });

    it('should preserve Markdown formatting in content', () => {
      const content = '- Item 1\n- Item 2\n\n**Bold text**';
      const result = createSection('test', 'Test', content);
      expect(result).toContain('- Item 1');
      expect(result).toContain('**Bold text**');
    });
  });

  describe('wrapInXML', () => {
    it('should wrap all sections in correct order', () => {
      const sections = {
        identity: 'Identity content',
        capabilities: 'Capabilities content',
        constraints: 'Constraints content',
        context: 'Context content',
        workflow: 'Workflow content',
        tool_usage: 'Tool usage content',
        output_format: 'Output format content',
        examples: 'Examples content',
      };

      const result = wrapInXML(sections);

      // Check that all sections are present
      expect(result).toContain('<identity>');
      expect(result).toContain('# Identity');
      expect(result).toContain('Identity content');
      expect(result).toContain('</identity>');

      expect(result).toContain('<capabilities>');
      expect(result).toContain('# Capabilities');
      expect(result).toContain('</capabilities>');

      expect(result).toContain('<examples>');
      expect(result).toContain('# Examples');
      expect(result).toContain('</examples>');
    });

    it('should maintain correct section order', () => {
      const sections = {
        identity: 'Identity',
        capabilities: 'Capabilities',
        constraints: 'Constraints',
        context: 'Context',
        workflow: 'Workflow',
        tool_usage: 'Tool usage',
        output_format: 'Output format',
        examples: 'Examples',
      };

      const result = wrapInXML(sections);

      // Check order by finding indices
      const identityIndex = result.indexOf('<identity>');
      const capabilitiesIndex = result.indexOf('<capabilities>');
      const constraintsIndex = result.indexOf('<constraints>');
      const contextIndex = result.indexOf('<context>');
      const workflowIndex = result.indexOf('<workflow>');
      const toolUsageIndex = result.indexOf('<tool_usage>');
      const outputFormatIndex = result.indexOf('<output_format>');
      const examplesIndex = result.indexOf('<examples>');

      expect(identityIndex).toBeLessThan(capabilitiesIndex);
      expect(capabilitiesIndex).toBeLessThan(constraintsIndex);
      expect(constraintsIndex).toBeLessThan(contextIndex);
      expect(contextIndex).toBeLessThan(workflowIndex);
      expect(workflowIndex).toBeLessThan(toolUsageIndex);
      expect(toolUsageIndex).toBeLessThan(outputFormatIndex);
      expect(outputFormatIndex).toBeLessThan(examplesIndex);
    });

    it('should skip empty sections', () => {
      const sections = {
        identity: 'Identity content',
        capabilities: '',
        constraints: 'Constraints content',
        context: '',
        workflow: 'Workflow content',
        tool_usage: '',
        output_format: '',
        examples: 'Examples content',
      };

      const result = wrapInXML(sections);

      expect(result).toContain('<identity>');
      expect(result).not.toContain('<capabilities>');
      expect(result).toContain('<constraints>');
      expect(result).not.toContain('<context>');
      expect(result).toContain('<workflow>');
      expect(result).not.toContain('<tool_usage>');
      expect(result).not.toContain('<output_format>');
      expect(result).toContain('<examples>');
    });

    it('should handle sections with only whitespace as empty', () => {
      const sections = {
        identity: 'Identity content',
        capabilities: '   ',
        constraints: '\n\n',
        context: '\t',
        workflow: 'Workflow content',
        tool_usage: '',
        output_format: '',
        examples: 'Examples content',
      };

      const result = wrapInXML(sections);

      expect(result).toContain('<identity>');
      expect(result).not.toContain('<capabilities>');
      expect(result).not.toContain('<constraints>');
      expect(result).not.toContain('<context>');
      expect(result).toContain('<workflow>');
      expect(result).toContain('<examples>');
    });

    it('should separate sections with double newlines', () => {
      const sections = {
        identity: 'Identity',
        capabilities: 'Capabilities',
        constraints: '',
        context: '',
        workflow: 'Workflow',
        tool_usage: '',
        output_format: '',
        examples: 'Examples',
      };

      const result = wrapInXML(sections);

      // Check that sections are separated by double newlines
      expect(result).toContain('</identity>\n\n<capabilities>');
      expect(result).toContain('</capabilities>\n\n<workflow>');
      expect(result).toContain('</workflow>\n\n<examples>');
    });
  });
});
