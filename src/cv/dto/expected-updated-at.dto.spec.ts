import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  UpdateCvContentPayloadDto,
  UpdateCvCustomizationDto,
  UpdateCvMetadataDto,
} from './cv.dto';

describe('expected_updated_at on the CV save DTOs', () => {
  // The app's global pipe (main.ts).
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  describe.each([
    ['UpdateCvContentPayloadDto', UpdateCvContentPayloadDto],
    ['UpdateCvCustomizationDto', UpdateCvCustomizationDto],
    ['UpdateCvMetadataDto', UpdateCvMetadataDto],
  ])('%s', (_name, metatype) => {
    const validate = (body: Record<string, unknown>) =>
      pipe.transform(body, { type: 'body', metatype });

    it('takes an ISO 8601 timestamp', async () => {
      await expect(
        validate({ expected_updated_at: '2026-10-29T10:00:00.123Z' }),
      ).resolves.toMatchObject({
        expected_updated_at: '2026-10-29T10:00:00.123Z',
      });
    });

    it('is optional', async () => {
      await expect(validate({})).resolves.toBeDefined();
    });

    it.each([['yesterday'], [12345], [true]])('refuses %p', async (value) => {
      await expect(validate({ expected_updated_at: value })).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
