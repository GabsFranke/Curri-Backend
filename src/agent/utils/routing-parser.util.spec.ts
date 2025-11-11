import {
  parseRoutingFromResponse,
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
