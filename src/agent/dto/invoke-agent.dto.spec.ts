import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { InvokeAgentDto } from './invoke-agent.dto';

async function modelGroupErrors(modelGroup: unknown) {
  const dto = plainToInstance(InvokeAgentDto, {
    session_id: 'session-1',
    user_message: 'Hello',
    model_group: modelGroup,
  });
  const errors = await validate(dto);
  return errors.filter((e) => e.property === 'model_group');
}

describe('InvokeAgentDto model_group', () => {
  it.each(['fast', 'quality', 'best'])('accepts %s', async (group) => {
    expect(await modelGroupErrors(group)).toHaveLength(0);
  });

  it('accepts a request without a model group', async () => {
    expect(await modelGroupErrors(undefined)).toHaveLength(0);
  });

  it('rejects an unknown model group', async () => {
    expect(await modelGroupErrors('premium')).toHaveLength(1);
  });
});

describe('InvokeAgentDto user_message', () => {
  const errorsFor = async (userMessage: string) =>
    (
      await validate(
        plainToInstance(InvokeAgentDto, {
          session_id: 'session-1',
          user_message: userMessage,
        }),
      )
    ).filter((e) => e.property === 'user_message');

  it('accepts a message of 100000 characters', async () => {
    expect(await errorsFor('a'.repeat(100000))).toHaveLength(0);
  });

  it('rejects a longer message', async () => {
    expect(await errorsFor('a'.repeat(100001))).toHaveLength(1);
  });
});
