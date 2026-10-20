import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateApplicationDto, UpdateApplicationDto } from './applications.dto';

describe('application DTOs', () => {
  // The app's global pipe (main.ts).
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  });
  const CV_ID = 'a1b2c3d4-e5f6-4890-9234-567890abcdef';
  const create = (body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype: CreateApplicationDto });
  const update = (body: Record<string, unknown>) =>
    pipe.transform(body, { type: 'body', metatype: UpdateApplicationDto });

  it('creates with or without a CV', async () => {
    const fields = {
      company_name: 'Acme',
      application_date: '2026-10-01T00:00:00Z',
    };

    await expect(create(fields)).resolves.toMatchObject(fields);
    await expect(create({ ...fields, cv_id: CV_ID })).resolves.toMatchObject({
      cv_id: CV_ID,
    });
  });

  it('takes cv_id null on update, to remove the CV', async () => {
    await expect(update({ cv_id: null })).resolves.toMatchObject({
      cv_id: null,
    });
  });

  it.each([
    ['a cv_id that is not a UUID', { cv_id: 'cv-1' }],
    ['a stage: only status changes set it', { stage: 'OFFER' }],
  ])('refuses %s', async (_case, body) => {
    await expect(update(body)).rejects.toThrow(BadRequestException);
  });
});
