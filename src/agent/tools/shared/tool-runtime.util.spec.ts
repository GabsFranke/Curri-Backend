import { getToolContext, getToolState } from './tool-runtime.util';

describe('tool-runtime.util', () => {
  describe('getToolState', () => {
    it('returns the legacy configurable.state as is', () => {
      const state = { shared_artifacts: { cvId: 'a' }, context: { cvId: 'b' } };
      const result = getToolState({
        configurable: { state: state as never },
      });
      expect(result).toBe(state);
    });

    it('prefers legacy state over top-level state', () => {
      const legacy = { shared_artifacts: { cvId: 'legacy' } };
      const result = getToolState({
        configurable: { state: legacy as never },
        state: { shared_artifacts: { cvId: 'new' } },
      });
      expect(result?.shared_artifacts?.cvId).toBe('legacy');
    });

    it('builds the state from createAgent top-level state and context', () => {
      const result = getToolState({
        state: { shared_artifacts: { cvId: 'a' }, messages: [] },
        context: { userId: 'u1', cvId: 'ctx' },
      });
      expect(result?.shared_artifacts).toEqual({ cvId: 'a' });
      expect(result?.context).toEqual({ userId: 'u1', cvId: 'ctx' });
    });

    it('falls back to state.context when no top-level context', () => {
      const result = getToolState({
        state: { context: { cvId: 'in-state' } },
      });
      expect(result?.context).toEqual({ cvId: 'in-state' });
    });

    it('works when configurable exists but holds no state', () => {
      const result = getToolState({
        configurable: { thread_id: 't' },
        state: { shared_artifacts: {} },
        context: { userId: 'u' },
      });
      expect(result?.context).toEqual({ userId: 'u' });
    });

    it('returns undefined when there is neither shape', () => {
      expect(getToolState(undefined)).toBeUndefined();
      expect(getToolState({ configurable: {} })).toBeUndefined();
    });
  });

  describe('getToolContext', () => {
    it('reads legacy configurable.context', () => {
      expect(
        getToolContext({ configurable: { context: { cvId: 'x' } } }),
      ).toEqual({ cvId: 'x' });
    });

    it('reads createAgent context', () => {
      expect(getToolContext({ context: { userId: 'u' } })).toEqual({
        userId: 'u',
      });
    });

    it('falls back to state.context', () => {
      expect(getToolContext({ state: { context: { cvId: 'y' } } })).toEqual({
        cvId: 'y',
      });
    });

    it('returns undefined when nothing is set', () => {
      expect(getToolContext({})).toBeUndefined();
    });
  });
});
