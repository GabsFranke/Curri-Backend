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
});
