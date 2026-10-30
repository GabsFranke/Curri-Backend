import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { SectionType } from '@prisma/client';
import { z } from 'zod';

// Concrete implementation for testing
class TestProfileTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'test_tool',
      description: 'Test tool',
      schema: z.object({}),
    });
  }

  protected async executeOperation(_args: Record<string, unknown>) {
    return {
      summary: 'test',
      uiAction: {
        type: 'PROFILE_ITEMS_STAGED' as const,
        id: 'test-id',
        payload: {},
      },
    };
  }

  // Expose protected methods for testing
  public testMergeProfileData<T extends Record<string, unknown>>(
    existing: T,
    updated: Partial<T>,
  ): T {
    return this.mergeProfileData(existing, updated);
  }

  public testAssertItemsExist(ids: Array<string | undefined>) {
    return this.assertItemsExist(SectionType.EXPERIENCE, ids);
  }

  public testTransformMetadataForStorage<T extends Record<string, unknown>>(
    data: T,
  ) {
    return this.transformMetadataForStorage(data);
  }
}

describe('BaseProfileStateTool - Metadata Handling', () => {
  let tool: TestProfileTool;
  let mockProfileVersionService: jest.Mocked<ProfileVersionService>;

  beforeEach(() => {
    mockProfileVersionService = {
      getSingleItemSection: jest.fn(),
      getProfileWithDrafts: jest.fn(),
      createDraftVersion: jest.fn(),
      updateSingleItemSection: jest.fn(),
      hasItem: jest.fn(),
    } as any;

    tool = new TestProfileTool(mockProfileVersionService, 'test-user-id');
  });

  describe('Scenario 1: New data from tool (first creation)', () => {
    it('should save new metadata as object format', () => {
      const newData = {
        name: 'John',
        lastName: 'Doe',
        metadata: {
          languages: [{ key: 'English', value: 'C2' }],
          experience_level: 'Senior Engineer',
          skills: ['TypeScript', 'Node.js'],
        },
      };

      const result = tool.testTransformMetadataForStorage(newData);

      expect(result).toEqual({
        name: 'John',
        lastName: 'Doe',
        metadata: {
          languages: [{ key: 'English', value: 'C2' }],
          experience_level: 'Senior Engineer',
          skills: ['TypeScript', 'Node.js'],
        },
      });
    });

    it('should handle legacy array format and convert to object', () => {
      const newDataWithArrayMetadata = {
        name: 'John',
        lastName: 'Doe',
        metadata: [
          { key: 'languages', value: [{ key: 'English', value: 'C2' }] },
          { key: 'experience_level', value: 'Senior Engineer' },
          { key: 'skills', value: ['TypeScript', 'Node.js'] },
        ],
      };

      const result = tool.testTransformMetadataForStorage(
        newDataWithArrayMetadata,
      );

      expect(result).toEqual({
        name: 'John',
        lastName: 'Doe',
        metadata: {
          languages: [{ key: 'English', value: 'C2' }],
          experience_level: 'Senior Engineer',
          skills: ['TypeScript', 'Node.js'],
        },
      });
    });
  });

  describe('Scenario 2: Update data from tool (partial update)', () => {
    it('should merge new metadata keys with existing ones', () => {
      const existingData = {
        name: 'John',
        lastName: 'Doe',
        metadata: {
          languages: [{ key: 'English', value: 'C2' }],
          experience_level: 'Senior Engineer',
          skills: ['TypeScript', 'Node.js'],
        },
      };

      const updateData: Partial<typeof existingData> = {
        metadata: {
          experience_level: 'Staff Engineer', // Update existing
          technologies: ['React', 'PostgreSQL'], // Add new
        },
      } as any;

      const result = tool.testMergeProfileData(existingData, updateData);

      expect(result).toEqual({
        name: 'John',
        lastName: 'Doe',
        metadata: {
          languages: [{ key: 'English', value: 'C2' }], // Preserved
          experience_level: 'Staff Engineer', // Updated
          skills: ['TypeScript', 'Node.js'], // Preserved
          technologies: ['React', 'PostgreSQL'], // Added
        },
      });
    });

    it('should handle nested metadata objects', () => {
      const existingData = {
        name: 'John',
        metadata: {
          contact: {
            email: 'john@example.com',
            phone: '123-456-7890',
          },
          skills: ['TypeScript'],
        },
      };

      const updateData: Partial<typeof existingData> = {
        metadata: {
          contact: {
            phone: '098-765-4321', // Update nested value
            linkedin: 'linkedin.com/in/john', // Add nested value
          },
        },
      } as any;

      const result = tool.testMergeProfileData(existingData, updateData);

      expect(result.metadata).toEqual({
        contact: {
          email: 'john@example.com', // Preserved
          phone: '098-765-4321', // Updated
          linkedin: 'linkedin.com/in/john', // Added
        },
        skills: ['TypeScript'], // Preserved
      });
    });

    it('should replace arrays entirely (not merge by index)', () => {
      const existingData = {
        name: 'John',
        highlights: ['Old highlight 1', 'Old highlight 2'],
        metadata: {
          skills: ['TypeScript', 'Node.js'],
        },
      };

      const updateData = {
        highlights: ['New highlight 1'], // Should replace entire array
        metadata: {
          skills: ['React', 'Python'], // Should replace entire array
        },
      };

      const result = tool.testMergeProfileData(existingData, updateData);

      // Arrays should be replaced entirely, not merged by index
      expect(result.highlights).toEqual(['New highlight 1']);
      expect(result.metadata.skills).toEqual(['React', 'Python']);
    });
  });

  describe('Scenario 3: Handle legacy numeric-key metadata', () => {
    it('should normalize legacy metadata with numeric keys', () => {
      const existingDataWithLegacyMetadata = {
        name: 'John',
        metadata: {
          '0': { key: 'languages', value: [{ key: 'English', value: 'C2' }] },
          '1': { key: 'experience_level', value: 'Senior Engineer' },
          '2': { key: 'skills', value: ['TypeScript', 'Node.js'] },
        },
      };

      const updateData: Partial<typeof existingDataWithLegacyMetadata> = {
        metadata: {
          experience_level: 'Staff Engineer',
          technologies: ['React'],
        },
      } as any;

      const result = tool.testMergeProfileData(
        existingDataWithLegacyMetadata,
        updateData,
      );

      // Should normalize legacy format and merge properly
      expect(result.metadata).toEqual({
        languages: [{ key: 'English', value: 'C2' }], // Normalized from "0"
        experience_level: 'Staff Engineer', // Updated (was in "1")
        skills: ['TypeScript', 'Node.js'], // Normalized from "2"
        technologies: ['React'], // Added
      });

      // Should not have numeric keys anymore
      expect(result.metadata['0']).toBeUndefined();
      expect(result.metadata['1']).toBeUndefined();
      expect(result.metadata['2']).toBeUndefined();
    });

    it('should handle mixed legacy and proper metadata', () => {
      const existingData = {
        name: 'John',
        metadata: {
          '0': { key: 'languages', value: ['English'] },
          skills: ['TypeScript'], // Already in proper format
          '1': { key: 'experience_level', value: 'Senior' },
        },
      };

      const updateData: Partial<typeof existingData> = {
        metadata: {
          experience_level: 'Staff',
          technologies: ['React'],
        },
      } as any;

      const result = tool.testMergeProfileData(existingData, updateData);

      expect(result.metadata).toEqual({
        languages: ['English'], // Normalized
        skills: ['TypeScript'], // Preserved
        experience_level: 'Staff', // Updated
        technologies: ['React'], // Added
      });
    });
  });

  describe('Scenario 4: Edge cases', () => {
    it('should handle empty metadata', () => {
      const existingData = {
        name: 'John',
        metadata: {},
      };

      const updateData = {
        metadata: {
          skills: ['TypeScript'],
        },
      };

      const result = tool.testMergeProfileData(existingData, updateData);

      expect(result.metadata).toEqual({
        skills: ['TypeScript'],
      });
    });

    it('should handle missing metadata in existing data', () => {
      const existingData = {
        name: 'John',
      };

      const updateData: any = {
        metadata: {
          skills: ['TypeScript'],
        },
      };

      const result = tool.testMergeProfileData(
        existingData,
        updateData,
      ) as typeof existingData & { metadata: Record<string, unknown> };

      expect(result.metadata).toEqual({
        skills: ['TypeScript'],
      });
    });

    it('should handle undefined metadata in update', () => {
      const existingData = {
        name: 'John',
        metadata: {
          skills: ['TypeScript'],
        },
      };

      const updateData = {
        name: 'Jane',
      };

      const result = tool.testMergeProfileData(existingData, updateData);

      expect(result.name).toBe('Jane');
      expect(result.metadata).toEqual({
        skills: ['TypeScript'], // Preserved
      });
    });

    it('should handle null values in metadata', () => {
      const existingData = {
        name: 'John',
        metadata: {
          skills: ['TypeScript'],
          experience_level: 'Senior',
        },
      };

      const updateData: any = {
        metadata: {
          experience_level: null, // Explicitly set to null
        },
      };

      const result = tool.testMergeProfileData(existingData, updateData);

      expect(result.metadata.experience_level).toBeNull();
      expect(result.metadata.skills).toEqual(['TypeScript']); // Preserved
    });
  });

  describe('Scenario 5: Real-world update scenarios', () => {
    it('should handle the investigation scenario (partial update with missing keys)', () => {
      // This is the exact scenario from the investigation
      const existingData = {
        name: 'Gabriel',
        email: 'frankegabriel@gmail.com',
        metadata: {
          technologies: ['Python', 'LLM copilots', 'AI tools'],
          skills: [
            'IT Infrastructure',
            'Backend Development',
            'DevOps Automation',
          ],
          qualities: ['Adaptable', 'Detail-oriented', 'Quick learner'],
          languages: [{ key: 'English', value: 'C2' }],
          experience_level: 'Software Engineer',
        },
      };

      const updateData: any = {
        metadata: {
          languages: [{ key: 'English', value: 'C2' }],
          experience_level: 'Full Stack Software Engineer',
        },
      };

      const result = tool.testMergeProfileData(existingData, updateData);

      // All existing keys should be preserved
      expect(result.metadata.technologies).toEqual([
        'Python',
        'LLM copilots',
        'AI tools',
      ]);
      expect(result.metadata.skills).toEqual([
        'IT Infrastructure',
        'Backend Development',
        'DevOps Automation',
      ]);
      expect(result.metadata.qualities).toEqual([
        'Adaptable',
        'Detail-oriented',
        'Quick learner',
      ]);

      // Updated keys should have new values
      expect(result.metadata.experience_level).toBe(
        'Full Stack Software Engineer',
      );
      expect(result.metadata.languages).toEqual([
        { key: 'English', value: 'C2' },
      ]);

      // Should NOT have duplicate keys
      expect(Object.keys(result.metadata)).not.toContain('0');
      expect(Object.keys(result.metadata)).not.toContain('1');
    });
  });

  describe('evidence follows highlight text on merge', () => {
    const existing: Record<string, unknown> = {
      highlights: ['A', 'B', 'C'],
      metadata: {
        evidence: [
          { highlight: 0, skills: [], metric: '40% faster' },
          { highlight: 2, skills: ['Go'] },
        ],
        team_size: '5',
      },
    };

    it('remaps evidence to the new indexes and drops entries whose text is gone', () => {
      const result = tool.testMergeProfileData(existing, {
        highlights: ['B', 'C'],
      });

      expect(result.highlights).toEqual(['B', 'C']);
      expect(result.metadata).toEqual({
        evidence: [{ highlight: 1, skills: ['Go'] }],
        team_size: '5',
      });
    });

    it('keeps evidence as it was when highlights are not sent', () => {
      const result = tool.testMergeProfileData(existing, { job_title: 'Lead' });

      expect(result.metadata).toEqual(existing.metadata);
    });

    it('uses evidence sent with the new highlights as it is', () => {
      const sent = [{ highlight: 0, skills: ['Rust'] }];

      const result = tool.testMergeProfileData(existing, {
        highlights: ['B', 'C'],
        metadata: { evidence: sent },
      });

      expect(result.metadata).toEqual({ evidence: sent, team_size: '5' });
    });
  });

  describe('assertItemsExist', () => {
    it('throws naming the ids the user has no item for', async () => {
      mockProfileVersionService.hasItem.mockImplementation(
        async (_userId, _section, canonicalId) => canonicalId === 'known',
      );

      await expect(
        tool.testAssertItemsExist(['known', 'missing', undefined]),
      ).rejects.toThrow(/No item with id missing/);
      expect(mockProfileVersionService.hasItem).toHaveBeenCalledWith(
        'test-user-id',
        SectionType.EXPERIENCE,
        'missing',
      );
    });

    it('passes when every id is the callers own', async () => {
      mockProfileVersionService.hasItem.mockResolvedValue(true);

      await expect(
        tool.testAssertItemsExist(['a', 'b']),
      ).resolves.toBeUndefined();
    });
  });
});
