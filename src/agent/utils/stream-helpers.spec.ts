import {
  isSubgraphEvent,
  extractTierAndAgent,
  extractMessagesFromSubgraphChunk,
  extractSharedArtifactsFromSubgraphChunk,
  formatNamespaceForLogging,
} from './stream-helpers';

describe('Stream Helpers', () => {
  describe('isSubgraphEvent', () => {
    it('should detect supervisor level subgraph event (empty namespace)', () => {
      const chunk = [[], { agent: { messages: [] } }];
      expect(isSubgraphEvent(chunk)).toBe(true);
    });

    it('should detect coordinator level subgraph event', () => {
      const chunk = [
        ['profiling_coordinator:2715a725-5eb1-5e9c-8456-244d0bbb386b'],
        { profile_analysis_specialist: { messages: [] } },
      ];
      expect(isSubgraphEvent(chunk)).toBe(true);
    });

    it('should detect specialist level subgraph event', () => {
      const chunk = [
        [
          'profiling_coordinator:2715a725-5eb1-5e9c-8456-244d0bbb386b',
          'profile_analysis_specialist:5ffd459a-668f-549c-9d06-b145c6182913',
        ],
        { agent: { messages: [] } },
      ];
      expect(isSubgraphEvent(chunk)).toBe(true);
    });

    it('should not detect regular graph event as subgraph', () => {
      const chunk = { agent: { messages: [] } };
      expect(isSubgraphEvent(chunk)).toBe(false);
    });

    it('should not detect invalid structures', () => {
      expect(isSubgraphEvent(null)).toBe(false);
      expect(isSubgraphEvent(undefined)).toBe(false);
      expect(isSubgraphEvent('string')).toBe(false);
      expect(isSubgraphEvent([1, 2, 3])).toBe(false);
      expect(isSubgraphEvent([[], null])).toBe(false);
    });
  });

  describe('extractTierAndAgent', () => {
    it('should extract supervisor tier from empty namespace', () => {
      const result = extractTierAndAgent([]);
      expect(result).toEqual({ tier: 'supervisor', agentName: 'supervisor' });
    });

    it('should extract coordinator tier and name', () => {
      const result = extractTierAndAgent([
        'profiling_coordinator:2715a725-5eb1-5e9c-8456-244d0bbb386b',
      ]);
      expect(result).toEqual({
        tier: 'coordinator',
        agentName: 'profiling_coordinator',
      });
    });

    it('should extract specialist tier and name', () => {
      const result = extractTierAndAgent([
        'profiling_coordinator:2715a725-5eb1-5e9c-8456-244d0bbb386b',
        'profile_analysis_specialist:5ffd459a-668f-549c-9d06-b145c6182913',
      ]);
      expect(result).toEqual({
        tier: 'specialist',
        agentName: 'profile_analysis_specialist',
      });
    });

    it('should handle document coordinator', () => {
      const result = extractTierAndAgent([
        'application_coordinator:abc123',
        'cv_content_specialist:def456',
      ]);
      expect(result).toEqual({
        tier: 'specialist',
        agentName: 'cv_content_specialist',
      });
    });
  });

  describe('extractMessagesFromSubgraphChunk', () => {
    it('should extract messages from supervisor level chunk', () => {
      const chunk: [string[], unknown] = [
        [],
        {
          agent: {
            messages: [{ role: 'assistant', content: 'Hello from supervisor' }],
          },
        },
      ];
      const messages = extractMessagesFromSubgraphChunk(chunk);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toEqual({
        role: 'assistant',
        content: 'Hello from supervisor',
      });
    });

    it('should extract messages from coordinator level chunk', () => {
      const chunk: [string[], unknown] = [
        ['profiling_coordinator:abc123'],
        {
          profile_analysis_specialist: {
            messages: [
              { role: 'assistant', content: 'Hello from coordinator' },
            ],
          },
        },
      ];
      const messages = extractMessagesFromSubgraphChunk(chunk);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toEqual({
        role: 'assistant',
        content: 'Hello from coordinator',
      });
    });

    it('should extract messages from specialist level chunk', () => {
      const chunk: [string[], unknown] = [
        ['profiling_coordinator:abc123', 'profile_analysis_specialist:def456'],
        {
          agent: {
            messages: [{ role: 'assistant', content: 'Hello from specialist' }],
          },
        },
      ];
      const messages = extractMessagesFromSubgraphChunk(chunk);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toEqual({
        role: 'assistant',
        content: 'Hello from specialist',
      });
    });

    it('should return empty array when no messages', () => {
      const chunk: [string[], unknown] = [[], { agent: {} }];
      const messages = extractMessagesFromSubgraphChunk(chunk);
      expect(messages).toEqual([]);
    });
  });

  describe('extractSharedArtifactsFromSubgraphChunk', () => {
    it('should extract shared artifacts from chunk', () => {
      const chunk: [string[], unknown] = [
        ['application_coordinator:abc123'],
        {
          cv_content_specialist: {
            shared_artifacts: { cvId: 'cv-123', templateId: 'template-456' },
          },
        },
      ];
      const artifacts = extractSharedArtifactsFromSubgraphChunk(chunk);
      expect(artifacts).toEqual({
        cvId: 'cv-123',
        templateId: 'template-456',
      });
    });

    it('should return empty object when no artifacts', () => {
      const chunk: [string[], unknown] = [[], { agent: { messages: [] } }];
      const artifacts = extractSharedArtifactsFromSubgraphChunk(chunk);
      expect(artifacts).toEqual({});
    });
  });

  describe('formatNamespaceForLogging', () => {
    it('should format empty namespace as supervisor', () => {
      expect(formatNamespaceForLogging([])).toBe('supervisor');
    });

    it('should format single level namespace', () => {
      expect(
        formatNamespaceForLogging([
          'profiling_coordinator:2715a725-5eb1-5e9c-8456-244d0bbb386b',
        ]),
      ).toBe('profiling_coordinator:2715a725-5eb1-5e9c-8456-244d0bbb386b');
    });

    it('should format multi-level namespace with separator', () => {
      expect(
        formatNamespaceForLogging([
          'profiling_coordinator:abc123',
          'profile_analysis_specialist:def456',
        ]),
      ).toBe(
        'profiling_coordinator:abc123 > profile_analysis_specialist:def456',
      );
    });
  });
});
