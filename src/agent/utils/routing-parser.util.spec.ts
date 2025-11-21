import {
  parseRoutingFromResponse,
  parseRoutingFromResponseWithError,
  stripRoutingTags,
  isValidRoutingDecision,
} from './routing-parser.util';

describe('routing-parser.util', () => {
  describe('parseRoutingFromResponse', () => {
    it('should parse valid routing XML', () => {
      const response = `I'll help you with that!

<routing>
  <next>document_coordinator</next>
  <reasoning>User wants to create a CV</reasoning>
</routing>`;

      const result = parseRoutingFromResponse(response);

      expect(result).toEqual({
        next: 'document_coordinator',
        reasoning: 'User wants to create a CV',
      });
    });

    it('should parse routing without reasoning', () => {
      const response = `Let me handle that.

<routing>
  <next>profiling_coordinator</next>
</routing>`;

      const result = parseRoutingFromResponse(response);

      expect(result).toEqual({
        next: 'profiling_coordinator',
        reasoning: undefined,
      });
    });

    it('should handle multiline content in tags', () => {
      const response = `Processing your request.

<routing>
  <next>cv_content_specialist</next>
  <reasoning>
    User needs CV content generation
    with job description analysis
  </reasoning>
</routing>`;

      const result = parseRoutingFromResponse(response);

      expect(result).toEqual({
        next: 'cv_content_specialist',
        reasoning:
          'User needs CV content generation\n    with job description analysis',
      });
    });

    it('should return null for missing routing block', () => {
      const response = 'Just a regular response without routing.';

      const result = parseRoutingFromResponse(response);

      expect(result).toBeNull();
    });

    it('should return null for malformed routing (missing next tag)', () => {
      const response = `Response text.

<routing>
  <reasoning>Some reasoning</reasoning>
</routing>`;

      const result = parseRoutingFromResponse(response);

      expect(result).toBeNull();
    });

    it('should handle __end__ routing', () => {
      const response = `Task complete!

<routing>
  <next>__end__</next>
  <reasoning>All work is done</reasoning>
</routing>`;

      const result = parseRoutingFromResponse(response);

      expect(result).toEqual({
        next: '__end__',
        reasoning: 'All work is done',
      });
    });

    it('should strip unknown XML tags from routing block', () => {
      const response = `I'll help you with that!

<routing>
  <next>document_coordinator</next>
  <reasoning>User wants to create a CV</reasoning>
  <confidence>high</confidence>
  <priority>urgent</priority>
  <estimated_time>5 minutes</estimated_time>
</routing>`;

      const result = parseRoutingFromResponse(response);

      // Should only extract known tags (next and reasoning)
      expect(result).toEqual({
        next: 'document_coordinator',
        reasoning: 'User wants to create a CV',
      });
    });
  });

  describe('parseRoutingFromResponseWithError', () => {
    it('should return error details for missing routing', () => {
      const response = 'Just a regular response without routing.';

      const result = parseRoutingFromResponseWithError(response);

      expect(result.decision).toBeNull();
      expect(result.error).toEqual({
        type: 'missing',
        message: 'No routing decision found',
        details:
          'Response must include <routing><next>target</next></routing> tags',
      });
    });

    it('should sanitize and recover from malformed XML with extra tags', () => {
      const response = `Response text.

<routing>
  <next>coordinator</next>
  <reasoning>Unclosed reasoning tag
</routing>`;

      const result = parseRoutingFromResponseWithError(response);

      // Sanitizer extracts valid tags and rebuilds XML
      expect(result.decision).toEqual({
        next: 'coordinator',
        reasoning: undefined, // Unclosed tag is ignored
      });
      expect(result.error).toBeUndefined();
    });

    it('should return error details for missing next tag', () => {
      const response = `Response text.

<routing>
  <reasoning>Some reasoning</reasoning>
</routing>`;

      const result = parseRoutingFromResponseWithError(response);

      expect(result.decision).toBeNull();
      expect(result.error).toEqual({
        type: 'invalid_structure',
        message: 'Invalid routing structure',
        details:
          'Routing block must contain a <next> tag with a valid target node name',
      });
    });

    it('should return decision without error for valid routing', () => {
      const response = `I'll help you with that!

<routing>
  <next>document_coordinator</next>
  <reasoning>User wants to create a CV</reasoning>
</routing>`;

      const result = parseRoutingFromResponseWithError(response);

      expect(result.decision).toEqual({
        next: 'document_coordinator',
        reasoning: 'User wants to create a CV',
      });
      expect(result.error).toBeUndefined();
    });

    it('should strip unknown tags and return decision', () => {
      const response = `Processing request.

<routing>
  <next>coordinator</next>
  <confidence>high</confidence>
  <reasoning>Valid reason</reasoning>
  <priority>urgent</priority>
</routing>`;

      const result = parseRoutingFromResponseWithError(response);

      expect(result.decision).toEqual({
        next: 'coordinator',
        reasoning: 'Valid reason',
      });
      expect(result.error).toBeUndefined();
    });
  });

  describe('stripRoutingTags', () => {
    it('should remove routing XML from response', () => {
      const response = `I'll help you with that!

<routing>
  <next>document_coordinator</next>
  <reasoning>User wants to create a CV</reasoning>
</routing>`;

      const result = stripRoutingTags(response);

      expect(result).toBe("I'll help you with that!");
    });

    it('should handle response without routing tags', () => {
      const response = 'Just a regular response.';

      const result = stripRoutingTags(response);

      expect(result).toBe('Just a regular response.');
    });

    it('should handle multiline routing blocks', () => {
      const response = `Here's what I'll do:
1. First step
2. Second step

<routing>
  <next>specialist</next>
  <reasoning>
    Multi-line
    reasoning
  </reasoning>
</routing>`;

      const result = stripRoutingTags(response);

      expect(result).toBe(
        "Here's what I'll do:\n1. First step\n2. Second step",
      );
    });
  });

  describe('isValidRoutingDecision', () => {
    it('should validate correct routing decision', () => {
      const decision = {
        next: 'document_coordinator',
        reasoning: 'Valid reason',
      };
      const allowedNodes = [
        'document_coordinator',
        'profiling_coordinator',
        '__end__',
      ];

      const result = isValidRoutingDecision(decision, allowedNodes);

      expect(result).toBe(true);
    });

    it('should reject invalid node name', () => {
      const decision = {
        next: 'invalid_coordinator',
        reasoning: 'Some reason',
      };
      const allowedNodes = [
        'document_coordinator',
        'profiling_coordinator',
        '__end__',
      ];

      const result = isValidRoutingDecision(decision, allowedNodes);

      expect(result).toBe(false);
    });

    it('should reject null decision', () => {
      const allowedNodes = [
        'document_coordinator',
        'profiling_coordinator',
        '__end__',
      ];

      const result = isValidRoutingDecision(null, allowedNodes);

      expect(result).toBe(false);
    });

    it('should validate __end__ routing', () => {
      const decision = {
        next: '__end__',
        reasoning: 'Task complete',
      };
      const allowedNodes = [
        'document_coordinator',
        'profiling_coordinator',
        '__end__',
      ];

      const result = isValidRoutingDecision(decision, allowedNodes);

      expect(result).toBe(true);
    });
  });
});
