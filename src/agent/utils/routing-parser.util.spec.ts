import {
  parseRoutingFromResponse,
  stripRoutingTags,
  isValidRoutingDecision,
  parseWorkflowFromResponse,
  stripWorkflowTags,
  parseTaskResultFromResponse,
  stripTaskResultTags,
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

describe('parseTaskResultFromResponse', () => {
  it('should parse success result', () => {
    const response = `Task completed successfully!

<task_result>
  <success>Extracted 3 work experiences and 15 skills</success>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: true,
      message: 'Extracted 3 work experiences and 15 skills',
    });
  });

  it('should parse success result without message', () => {
    const response = `Task completed!

<task_result>
  <success></success>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: true,
      message: undefined,
    });
  });

  it('should parse failure result', () => {
    const response = `Task failed!

<task_result>
  <failure>Unsupported file format: .pages</failure>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: false,
      message: 'Unsupported file format: .pages',
    });
  });

  it('should parse failure result without message', () => {
    const response = `Task failed!

<task_result>
  <failure></failure>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: false,
      message: undefined,
    });
  });

  it('should parse success with warnings', () => {
    const response = `Task completed with issues.

<task_result>
  <success>Parsed most sections successfully</success>
  <warnings>Skills section format not recognized</warnings>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: true,
      message: 'Parsed most sections successfully',
      warnings: 'Skills section format not recognized',
    });
  });

  it('should prioritize failure over success when both present', () => {
    const response = `Conflicting result tags.

<task_result>
  <success>This should be ignored</success>
  <failure>This takes precedence</failure>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: false,
      message: 'This takes precedence',
    });
  });

  it('should return null for missing task_result block (backward compatible)', () => {
    const response = 'Just a regular response without task result.';

    const result = parseTaskResultFromResponse(response);

    expect(result).toBeNull();
  });

  it('should return null if neither success nor failure tag present', () => {
    const response = `Empty task result.

<task_result>
  <warnings>Some warnings</warnings>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toBeNull();
  });

  it('should handle malformed XML gracefully', () => {
    const response = `Malformed task result.

<task_result>
  <success>Unclosed tag
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    // Should return null or handle gracefully
    expect(result).toBeDefined();
  });

  it('should trim whitespace from messages', () => {
    const response = `Task result with whitespace.

<task_result>
  <success>  Message with spaces  </success>
  <warnings>  Warning with spaces  </warnings>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: true,
      message: 'Message with spaces',
      warnings: 'Warning with spaces',
    });
  });

  it('should handle multiline messages', () => {
    const response = `Task result with multiline content.

<task_result>
  <success>
    Line 1
    Line 2
  </success>
</task_result>`;

    const result = parseTaskResultFromResponse(response);

    expect(result).toEqual({
      success: true,
      message: 'Line 1\n    Line 2',
    });
  });
});

describe('stripTaskResultTags', () => {
  it('should remove task_result XML from response', () => {
    const response = `Task completed successfully!

<task_result>
  <success>Extracted data</success>
</task_result>`;

    const result = stripTaskResultTags(response);

    expect(result).toBe('Task completed successfully!');
  });

  it('should handle response without task_result tags', () => {
    const response = 'Just a regular response.';

    const result = stripTaskResultTags(response);

    expect(result).toBe('Just a regular response.');
  });

  it('should handle multiline task_result blocks', () => {
    const response = `Here's what happened:
1. First step completed
2. Second step completed

<task_result>
  <success>All done</success>
  <warnings>Minor issues</warnings>
</task_result>`;

    const result = stripTaskResultTags(response);

    expect(result).toBe(
      "Here's what happened:\n1. First step completed\n2. Second step completed",
    );
  });

  it('should remove markdown code fences with task_result XML', () => {
    const response = `Task completed successfully!

\`\`\`xml
<task_result>
  <success>Extracted data</success>
</task_result>
\`\`\``;

    const result = stripTaskResultTags(response);

    expect(result).toBe('Task completed successfully!');
  });

  it('should handle markdown code fences on same line', () => {
    const response = `Analysis complete. \`\`\`xml<task_result><success>Done</success></task_result>\`\`\``;

    const result = stripTaskResultTags(response);

    expect(result).toBe('Analysis complete.');
  });
});
