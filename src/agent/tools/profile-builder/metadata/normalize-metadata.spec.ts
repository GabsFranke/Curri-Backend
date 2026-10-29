import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { createUiAction } from '../../../dto/ui-action.factory';

// Test implementation of BaseMetadataTool
class TestMetadataTool extends BaseMetadataTool {
  protected async executeOperation(): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    return {
      summary: 'test',
      uiAction: createUiAction('PROFILE_ITEMS_STAGED', {
        section: 'aboutMe',
        updated: [],
      }),
    };
  }

  // Expose protected method for testing
  public testNormalizeMetadata(
    metadata: Record<string, unknown>,
    highlightCount?: number,
  ): Record<string, unknown> {
    return this.normalizeMetadata(metadata, highlightCount);
  }
}

describe('BaseMetadataTool - normalizeMetadata', () => {
  let tool: TestMetadataTool;

  beforeEach(() => {
    const mockProfileVersionService = {} as ProfileVersionService;
    tool = new TestMetadataTool(mockProfileVersionService, 'test-user-id', {
      name: 'test_tool',
      description: 'Test tool',
      schema: {} as any,
    });
  });

  it('should normalize array-like metadata structure to flat object', () => {
    const input = {
      '0': { key: 'technologies', value: ['Python', 'Rust', 'Node.js'] },
      '1': { key: 'skills', value: ['Backend', 'DevOps'] },
      '2': {
        key: 'languages',
        value: [{ English: 'C2' }, { Spanish: 'Native' }],
      },
    };

    const result = tool.testNormalizeMetadata(input);

    expect(result).toEqual({
      technologies: ['Python', 'Rust', 'Node.js'],
      skills: ['Backend', 'DevOps'],
      languages: [{ English: 'C2' }, { Spanish: 'Native' }],
    });
  });

  it('should preserve already-normalized metadata', () => {
    const input = {
      technologies: ['Python', 'Rust'],
      skills: ['Backend'],
      languages: [{ English: 'C2' }],
    };

    const result = tool.testNormalizeMetadata(input);

    expect(result).toEqual(input);
  });

  it('should handle mixed format (legacy + new)', () => {
    const input = {
      '0': { key: 'technologies', value: ['Python'] },
      skills: ['Backend'],
      '2': { key: 'languages', value: [{ English: 'C2' }] },
    };

    const result = tool.testNormalizeMetadata(input);

    expect(result).toEqual({
      technologies: ['Python'],
      skills: ['Backend'],
      languages: [{ English: 'C2' }],
    });
  });

  it('should handle empty metadata', () => {
    const input = {};
    const result = tool.testNormalizeMetadata(input);
    expect(result).toEqual({});
  });

  it('should preserve non-numeric keys even if they look like numbers', () => {
    const input = {
      '0': { key: 'technologies', value: ['Python'] },
      team_size: '5',
      '10x': 'engineer',
    };

    const result = tool.testNormalizeMetadata(input);

    expect(result).toEqual({
      technologies: ['Python'],
      team_size: '5',
      '10x': 'engineer',
    });
  });

  it('should handle metadata with null or undefined values', () => {
    const input = {
      '0': { key: 'technologies', value: ['Python'] },
      skills: null,
      languages: undefined,
    };

    const result = tool.testNormalizeMetadata(input);

    expect(result).toEqual({
      technologies: ['Python'],
      skills: null,
      languages: undefined,
    });
  });

  it('should dedupe skills and technologies case-insensitively', () => {
    const input = {
      '0': { key: 'technologies', value: ['Python', 'python'] },
      skills: ['Backend', 'backend', 'DevOps'],
    };

    const result = tool.testNormalizeMetadata(input);

    expect(result).toEqual({
      technologies: ['Python'],
      skills: ['Backend', 'DevOps'],
    });
  });

  it('should drop evidence entries whose highlight index is out of range', () => {
    const input = {
      skills: ['Backend'],
      evidence: [
        { highlight: 0, skills: ['Docker', 'docker'], metric: '60%' },
        { highlight: 3, skills: ['AWS'] },
      ],
    };

    const result = tool.testNormalizeMetadata(input, 2);

    expect(result).toEqual({
      skills: ['Backend'],
      evidence: [{ highlight: 0, skills: ['Docker'], metric: '60%' }],
    });
  });
});
