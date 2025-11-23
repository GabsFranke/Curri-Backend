import { buildToolRoutingInstructions } from './tool-routing-instructions.constant';

describe('buildToolRoutingInstructions', () => {
  it('should include all provided targets in the instructions', () => {
    const targets = ['specialist_a', 'specialist_b', '__end__'];
    const instructions = buildToolRoutingInstructions(targets);

    expect(instructions).toContain('specialist_a');
    expect(instructions).toContain('specialist_b');
    expect(instructions).toContain('__end__');
  });

  it('should include route_to tool usage instructions', () => {
    const targets = ['wait_for_user', '__end__'];
    const instructions = buildToolRoutingInstructions(targets);

    expect(instructions).toContain('route_to');
    expect(instructions).toContain('When to Use route_to');
    expect(instructions).toContain('How to Use route_to');
  });

  it('should include examples of route_to usage', () => {
    const targets = ['specialist_a', '__end__'];
    const instructions = buildToolRoutingInstructions(targets);

    expect(instructions).toContain('Examples');
    expect(instructions).toContain('Example:');
    // Should have at least 2 examples for these targets
    const exampleCount = (instructions.match(/### Example:/g) || []).length;
    expect(exampleCount).toBeGreaterThanOrEqual(2);
  });

  it('should clarify that route_to can be called alongside other tools', () => {
    const targets = ['specialist_a', '__end__'];
    const instructions = buildToolRoutingInstructions(targets);

    expect(instructions).toContain('alongside other tools');
  });

  it('should add helpful descriptions for special targets', () => {
    const targets = ['__end__', 'wait_for_user', 'some_specialist'];
    const instructions = buildToolRoutingInstructions(targets);

    expect(instructions).toContain('End the conversation');
    expect(instructions).toContain('Pause and wait for user input');
    expect(instructions).toContain('Delegate to this agent');
  });

  it('should explain when routing is required', () => {
    const targets = ['specialist_a', '__end__'];
    const instructions = buildToolRoutingInstructions(targets);

    expect(instructions).toContain('When you need to delegate');
    expect(instructions).toContain('When the conversation is complete');
    expect(instructions).toContain('When you need user input');
  });
});
