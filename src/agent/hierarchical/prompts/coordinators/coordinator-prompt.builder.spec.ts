import { buildCoordinatorPrompt } from './coordinator-prompt.builder';
import { PROFILING_COORDINATOR_ROLE } from '../shared/agent-roles.constant';

describe('buildCoordinatorPrompt', () => {
  it('should include todo management instructions', () => {
    const prompt = buildCoordinatorPrompt({
      role: PROFILING_COORDINATOR_ROLE,
      focusArea: 'Test focus area',
      specialistCapabilities: 'Test capabilities',
      routingTargets: ['specialist1', 'specialist2', 'END'],
    });

    // Verify todo management instructions are present
    expect(prompt).toContain('todo_write');
    expect(prompt).toContain('TODO MANAGEMENT');
    expect(prompt).toContain('"merge": true');
    expect(prompt).toContain('"merge": false');
    expect(prompt).toContain('Creating Todos');
    expect(prompt).toContain('Updating Todos');

    // Verify workflow XML instructions are NOT present
    expect(prompt).not.toContain('<workflow>');
    expect(prompt).not.toContain('<subtask');
    expect(prompt).not.toContain('Workflow XML');
  });

  it('should include routing instructions', () => {
    const prompt = buildCoordinatorPrompt({
      role: PROFILING_COORDINATOR_ROLE,
      focusArea: 'Test focus area',
      specialistCapabilities: 'Test capabilities',
      routingTargets: ['specialist1', 'specialist2', 'END'],
    });

    expect(prompt).toContain('routing');
    expect(prompt).toContain('specialist1');
    expect(prompt).toContain('specialist2');
  });

  it('should include role and focus area', () => {
    const prompt = buildCoordinatorPrompt({
      role: PROFILING_COORDINATOR_ROLE,
      focusArea: 'Profile building and analysis',
      specialistCapabilities: 'Test capabilities',
      routingTargets: ['END'],
    });

    expect(prompt).toContain('Profile building and analysis');
    expect(prompt).toContain(PROFILING_COORDINATOR_ROLE.title);
  });
});
