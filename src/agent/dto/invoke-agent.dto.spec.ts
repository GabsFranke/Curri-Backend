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
