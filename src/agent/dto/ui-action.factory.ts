import { randomUUID } from 'crypto';
import { UiActionDto, UiActionType } from './ui-action.dto';

export function createUiAction(
  type: UiActionType,
  payload?: Record<string, unknown>,
): UiActionDto {
  return {
    id: randomUUID(),
    type,
    payload,
  };
}
