import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateCvCustomizationDto } from './cv.dto';

describe('UpdateCvCustomizationDto section_order', () => {
  // The app's global pipe (main.ts).
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype: UpdateCvCustomizationDto });

  it('takes an array of known section keys', async () => {
    await expect(
      validate({ section_order: ['experience', 'summary', 'skills'] }),
    ).resolves.toMatchObject({
      section_order: ['experience', 'summary', 'skills'],
    });
    await expect(validate({ section_order: [] })).resolves.toMatchObject({
      section_order: [],
    });
  });

  it('is optional', async () => {
    await expect(
      validate({ section_visibility: { summary: false } }),
    ).resolves.toMatchObject({ section_visibility: { summary: false } });
  });

  it.each([
    ['an unknown key', ['summary', 'hobbies']],
    ['a repeated key', ['summary', 'summary']],
    ['a non-string', ['summary', 3]],
    ['an object', { summary: 0 }],
    ['a string', 'summary,experience'],
  ])('refuses %s', async (_label, section_order) => {
    await expect(validate({ section_order })).rejects.toThrow(
      BadRequestException,
    );
  });
});
