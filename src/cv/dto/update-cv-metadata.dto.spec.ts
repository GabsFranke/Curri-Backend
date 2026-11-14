import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateCvMetadataDto } from './cv.dto';

describe('UpdateCvMetadataDto', () => {
  // The app's global pipe (main.ts).
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype: UpdateCvMetadataDto });

  it('refuses a thumbnail key: only thumbnail generation writes it', async () => {
    await expect(
      validate({
        thumbnail_storage_location_key:
          'https://storage.googleapis.com/b/thumbnails/public/templates/template-1.jpg',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('still takes the fields a client edits', async () => {
    await expect(
      validate({ cv_name: 'My CV', tags: ['remote'] }),
    ).resolves.toMatchObject({
      cv_name: 'My CV',
      tags: ['remote'],
    });
  });

  it.each([
    ['a CV name over 120 characters', { cv_name: 'x'.repeat(121) }],
    [
      'more than 30 tags',
      { tags: Array.from({ length: 31 }, (_, i) => `t${i}`) },
    ],
    ['a tag over 50 characters', { tags: ['x'.repeat(51)] }],
    ['notes over 2000 characters', { notes: 'x'.repeat(2001) }],
    [
      'a job description over 20000 characters',
      { job_description: 'x'.repeat(20_001) },
    ],
  ])('refuses %s', async (_case, body) => {
    await expect(validate(body)).rejects.toThrow(BadRequestException);
  });

  it('takes 30 tags of 50 characters', async () => {
    const tags = Array.from({ length: 30 }, (_, i) => `${i}`.padEnd(50, 'x'));

    await expect(validate({ tags })).resolves.toMatchObject({ tags });
  });
});
