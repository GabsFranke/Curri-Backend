import { toJsonSchema } from '@langchain/core/utils/json_schema';
import { TodoReadTool } from './todo/todo-read.tool';
import { TodoWriteTool } from './todo/todo-write.tool';
import {
  BulkAddAboutMeMetadataTool,
  BulkAddSectionMetadataTool,
  BulkUpdateAboutMeMetadataTool,
  BulkUpdateSectionMetadataTool,
} from './profile-builder/metadata';
import { BulkAddSkillsSummaryMetadataTool } from './profile-builder/metadata/bulk-add-skills-summary-metadata.tool';
import { BulkUpdateSkillsSummaryMetadataTool } from './profile-builder/metadata/bulk-update-skills-summary-metadata.tool';
import { SearchProfileTool } from './profile-builder/search-profile.tool';
import { SearchProfileForJobTool } from './profile-builder/search-profile-for-job.tool';

/** The JSON schema langchain hands the model when it binds a tool. */
const boundSchema = (tool: { schema: unknown }) =>
  toJsonSchema(tool.schema as never) as {
    required?: string[];
    properties: Record<string, { additionalProperties?: unknown }>;
  };

describe('tool schemas as bound to the model', () => {
  const todoService = {
    getTodos: jest.fn().mockResolvedValue([]),
    writeTodos: jest.fn().mockResolvedValue([]),
  } as never;

  it('read_todo does not list its defaulted fields as required', () => {
    const schema = boundSchema(new TodoReadTool(todoService, 's1'));
    expect(schema.required ?? []).not.toContain('filter');
    expect(schema.required ?? []).not.toContain('include_details');
  });

  it('write_todo does not list operation as required', () => {
    const schema = boundSchema(new TodoWriteTool(todoService, 's1'));
    expect(schema.required ?? []).not.toContain('operation');
    expect(schema.required).toEqual(
      expect.arrayContaining(['todos', 'user_facing_msg']),
    );
  });

  it('read_todo still applies its defaults when the model omits them', async () => {
    const getTodos = jest.fn().mockResolvedValue([
      {
        todo_id: '1',
        content: 'Task',
        status: 'PENDING',
        owner: 'curri',
        details: null,
        depth: 0,
      },
    ]);
    const tool = new TodoReadTool({ getTodos } as never, 's1');
    const out = JSON.parse((await tool.invoke({})) as string);
    expect(out.filter).toBe('all');
    expect(out.summary).toContain('1: Task [curri]');
  });

  it('write_todo still defaults to create when operation is omitted', async () => {
    const writeTodos = jest.fn().mockResolvedValue([]);
    const tool = new TodoWriteTool({ writeTodos } as never, 's1');
    await tool.invoke({
      todos: [{ id: '1', content: 'Task' }],
      user_facing_msg: 'Creating task',
    });
    expect(writeTodos).toHaveBeenCalledWith(
      's1',
      [{ id: '1', content: 'Task' }],
      'create',
    );
  });

  it('search tools do not list limit as required', () => {
    const svc = {} as never;
    for (const tool of [
      new SearchProfileTool(svc, 'u'),
      new SearchProfileForJobTool(svc, 'u'),
    ]) {
      expect(boundSchema(tool).required ?? []).not.toContain('limit');
    }
  });

  it('bulk metadata tools tell the model extra metadata keys are allowed', () => {
    const svc = {} as never;
    const tools = [
      new BulkAddAboutMeMetadataTool(svc, 'u'),
      new BulkUpdateAboutMeMetadataTool(svc, 'u'),
      new BulkAddSectionMetadataTool(svc, 'u'),
      new BulkUpdateSectionMetadataTool(svc, 'u'),
      new BulkAddSkillsSummaryMetadataTool(svc, 'u'),
      new BulkUpdateSkillsSummaryMetadataTool(svc, 'u'),
    ];
    for (const tool of tools) {
      const meta = boundSchema(tool).properties.metadata;
      expect(meta.additionalProperties).not.toBe(false);
    }
  });
});
