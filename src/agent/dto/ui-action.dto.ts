import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export type UiActionType =
  | 'REDIRECT'
  | 'FOCUS_CV'
  | 'SET_AGENT_SELECTOR'
  | 'SHOW_SNACKBAR'
  | 'UPDATE_CV_SECTION'
  | 'TEMPLATE_CREATED'
  | 'TEMPLATE_UPDATED'
  | 'PROFILE_ITEMS_STAGED'
  | 'QUOTA_WARNING'
  | 'FALLBACK_ACTIVE'
  | 'FALLBACK_SUCCESS'
  | 'TODOS_UPDATED';

export class UiActionDto {
  @ApiProperty({
    description: 'A unique identifier for the UI action.',
    example: 'a1b2c3d4-e5f6-7890-1234-567890abcdef',
  })
  id: string;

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
