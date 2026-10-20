import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import type { CvApplication, CvApplicationEvent } from '@prisma/client';
import { CreateCvApplicationDto, UpdateCvApplicationDto } from './cv.dto';

/** `POST /applications` body: an application, sent with one of your CVs or none. */
export class CreateApplicationDto extends CreateCvApplicationDto {
  @ApiPropertyOptional({
    format: 'uuid',
    example: 'a1b2c3d4-e5f6-4890-9234-567890abcdef',
    description: 'One of your CVs, the one the application was sent with',
  })
  @IsOptional()
  @IsUUID()
  cv_id?: string;
}

/** `PATCH /applications/:id` body. */
export class UpdateApplicationDto extends UpdateCvApplicationDto {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    example: 'a1b2c3d4-e5f6-4890-9234-567890abcdef',
    description:
      'One of your CVs, the one the application was sent with; null removes the CV',
  })
  @IsOptional()
  @IsUUID()
  cv_id?: string | null;
}

/** An application as the API returns it, with the CV it was sent with. */
export type ApplicationWithCv = CvApplication & {
  cv: { id: string; cv_name: string | null } | null;
};

/** One status change; `from_status` null = the application was added. */
export type ApplicationEvent = Omit<CvApplicationEvent, 'application_id'>;

/** `GET /applications/:id`: the application and its events, oldest first. */
export type ApplicationDetail = ApplicationWithCv & {
  events: ApplicationEvent[];
};
