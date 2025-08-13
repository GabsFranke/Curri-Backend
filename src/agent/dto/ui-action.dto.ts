import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export type UiActionType =
  | 'REDIRECT'
  | 'SET_AGENT_SELECTOR'
  | 'SHOW_SNACKBAR'
  | 'UPDATE_STATE'
  | 'UPDATE_PROFILE_ITEM'
  | 'UPDATE_CV_SECTION';

export class UiActionDto {
  @ApiProperty({
    description: 'The type of UI action to be performed by the client.',
    example: 'REDIRECT',
  })
  type: UiActionType;

  @ApiPropertyOptional({
    description: 'A payload of data required for the UI action.',
    example: { path: '/dashboard/my-cvs', cvId: 'some-cv-id' },
  })
  payload?: Record<string, unknown>;
}
