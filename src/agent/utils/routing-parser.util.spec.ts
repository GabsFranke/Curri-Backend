import {
  parseRoutingFromResponse,
  parseRoutingFromResponseWithError,
  stripRoutingTags,
  isValidRoutingDecision,
  parseWorkflowFromResponse,
  stripWorkflowTags,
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

describe('parseWorkflowFromResponse', () => {
  it('should parse valid workflow with tasks', () => {
    const response = `I'll create a workflow for this request.

<workflow>
  <task agent="profiling_coordinator" description="Import resume and build profile" />
  <task agent="document_coordinator" description="Create CV" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profiling_coordinator',
          description: 'Import resume and build profile',
        },
        {
          agent: 'document_coordinator',
          description: 'Create CV',
        },
      ],
    });
  });

  it('should parse valid workflow with subtasks', () => {
    const response = `Breaking down the task into subtasks.

<workflow>
  <subtask agent="profile_import_specialist" description="Parse resume file" />
  <subtask agent="profile_section_specialist" description="Populate sections" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      subtasks: [
        {
          agent: 'profile_import_specialist',
          description: 'Parse resume file',
        },
        {
          agent: 'profile_section_specialist',
          description: 'Populate sections',
        },
      ],
    });
  });

  it('should parse workflow with both tasks and subtasks', () => {
    const response = `Creating a comprehensive workflow.

<workflow>
  <task agent="profiling_coordinator" description="Build profile" />
  <subtask agent="profile_import_specialist" description="Import data" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profiling_coordinator',
          description: 'Build profile',
        },
      ],
      subtasks: [
        {
          agent: 'profile_import_specialist',
          description: 'Import data',
        },
      ],
    });
  });

  it('should return null for missing workflow block', () => {
    const response = 'Just a regular response without workflow.';

    const result = parseWorkflowFromResponse(response);

    expect(result).toBeNull();
  });

  it('should skip tasks with missing agent attribute', () => {
    const response = `Workflow with invalid task.

<workflow>
  <task description="Missing agent attribute" />
  <task agent="valid_coordinator" description="Valid task" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'valid_coordinator',
          description: 'Valid task',
        },
      ],
    });
  });

  it('should skip tasks with missing description attribute', () => {
    const response = `Workflow with invalid task.

<workflow>
  <task agent="some_coordinator" />
  <task agent="valid_coordinator" description="Valid task" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'valid_coordinator',
          description: 'Valid task',
        },
      ],
    });
  });

  it('should skip tasks with empty agent or description', () => {
    const response = `Workflow with empty attributes.

<workflow>
  <task agent="" description="Empty agent" />
  <task agent="some_coordinator" description="" />
  <task agent="valid_coordinator" description="Valid task" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'valid_coordinator',
          description: 'Valid task',
        },
      ],
    });
  });

  it('should return null if no valid tasks or subtasks found', () => {
    const response = `Workflow with only invalid entries.

<workflow>
  <task agent="" description="Empty agent" />
  <task description="Missing agent" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toBeNull();
  });

  it('should handle malformed XML gracefully', () => {
    const response = `Malformed workflow.

<workflow>
  <task agent="coordinator" description="Unclosed tag
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    // Should return null or handle gracefully
    expect(result).toBeDefined();
  });

  it('should trim whitespace from agent and description', () => {
    const response = `Workflow with extra whitespace.

<workflow>
  <task agent="  profiling_coordinator  " description="  Import resume  " />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profiling_coordinator',
          description: 'Import resume',
        },
      ],
    });
  });

  it('should parse task with optional goal field', () => {
    const response = `Creating task with goal.

<workflow>
  <task agent="profile_import_specialist" description="Parse resume file" goal="Extract all work experience and education data" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profile_import_specialist',
          description: 'Parse resume file',
          goal: 'Extract all work experience and education data',
        },
      ],
    });
  });

  it('should parse task with optional context field', () => {
    const response = `Creating task with context.

<workflow>
  <task agent="cv_content_specialist" description="Generate CV content" context="User is applying for senior software engineer role at tech startup" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'cv_content_specialist',
          description: 'Generate CV content',
          context:
            'User is applying for senior software engineer role at tech startup',
        },
      ],
    });
  });

  it('should parse task with optional constraints field', () => {
    const response = `Creating task with constraints.

<workflow>
  <task agent="document_coordinator" description="Create CV" constraints="Must fit on one page, use professional tone" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'document_coordinator',
          description: 'Create CV',
          constraints: 'Must fit on one page, use professional tone',
        },
      ],
    });
  });

  it('should parse task with all optional context fields', () => {
    const response = `Creating task with all optional fields.

<workflow>
  <task agent="profile_import_specialist" description="Parse resume file" goal="Extract all relevant data" context="User uploaded a PDF resume" constraints="Handle multi-column layouts" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profile_import_specialist',
          description: 'Parse resume file',
          goal: 'Extract all relevant data',
          context: 'User uploaded a PDF resume',
          constraints: 'Handle multi-column layouts',
        },
      ],
    });
  });

  it('should parse subtask with optional context fields', () => {
    const response = `Creating subtask with optional fields.

<workflow>
  <subtask agent="profile_section_specialist" description="Populate work experience" goal="Create detailed work history" context="User has 10 years of experience" constraints="Focus on last 5 years" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      subtasks: [
        {
          agent: 'profile_section_specialist',
          description: 'Populate work experience',
          goal: 'Create detailed work history',
          context: 'User has 10 years of experience',
          constraints: 'Focus on last 5 years',
        },
      ],
    });
  });

  it('should handle attributes in any order', () => {
    const response = `Creating task with attributes in different order.

<workflow>
  <task goal="Extract data" agent="profile_import_specialist" constraints="Handle errors gracefully" description="Parse resume file" context="PDF format" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profile_import_specialist',
          description: 'Parse resume file',
          goal: 'Extract data',
          context: 'PDF format',
          constraints: 'Handle errors gracefully',
        },
      ],
    });
  });

  it('should omit optional fields when empty', () => {
    const response = `Creating task with empty optional fields.

<workflow>
  <task agent="coordinator" description="Do work" goal="" context="" constraints="" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'coordinator',
          description: 'Do work',
        },
      ],
    });
  });

  it('should trim whitespace from optional fields', () => {
    const response = `Creating task with whitespace in optional fields.

<workflow>
  <task agent="coordinator" description="Do work" goal="  Extract data  " context="  User context  " constraints="  Some constraints  " />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'coordinator',
          description: 'Do work',
          goal: 'Extract data',
          context: 'User context',
          constraints: 'Some constraints',
        },
      ],
    });
  });

  it('should handle mixed tasks with and without optional fields', () => {
    const response = `Creating mixed workflow.

<workflow>
  <task agent="coordinator1" description="Task without optional fields" />
  <task agent="coordinator2" description="Task with goal" goal="Achieve something" />
  <task agent="coordinator3" description="Task with all fields" goal="Goal" context="Context" constraints="Constraints" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'coordinator1',
          description: 'Task without optional fields',
        },
        {
          agent: 'coordinator2',
          description: 'Task with goal',
          goal: 'Achieve something',
        },
        {
          agent: 'coordinator3',
          description: 'Task with all fields',
          goal: 'Goal',
          context: 'Context',
          constraints: 'Constraints',
        },
      ],
    });
  });

  it('should maintain backward compatibility with old format', () => {
    const response = `Old format workflow.

<workflow>
  <task agent="profiling_coordinator" description="Import resume and build profile" />
  <task agent="document_coordinator" description="Create CV" />
</workflow>`;

    const result = parseWorkflowFromResponse(response);

    expect(result).toEqual({
      tasks: [
        {
          agent: 'profiling_coordinator',
          description: 'Import resume and build profile',
        },
        {
          agent: 'document_coordinator',
          description: 'Create CV',
        },
      ],
    });
  });
});

describe('stripWorkflowTags', () => {
  it('should remove workflow XML from response', () => {
    const response = `I'll create a workflow for this.

<workflow>
  <task agent="profiling_coordinator" description="Import resume" />
  <task agent="document_coordinator" description="Create CV" />
</workflow>`;

    const result = stripWorkflowTags(response);

    expect(result).toBe("I'll create a workflow for this.");
  });

  it('should handle response without workflow tags', () => {
    const response = 'Just a regular response.';

    const result = stripWorkflowTags(response);

    expect(result).toBe('Just a regular response.');
  });

  it('should handle multiline workflow blocks', () => {
    const response = `Here's the plan:
1. First step
2. Second step

<workflow>
  <task agent="coordinator" description="Do work" />
</workflow>`;

    const result = stripWorkflowTags(response);

    expect(result).toBe("Here's the plan:\n1. First step\n2. Second step");
  });
});
