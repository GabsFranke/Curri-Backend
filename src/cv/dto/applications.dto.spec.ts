import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  BulkApplicationActionDto,
  CreateApplicationDto,
  UpdateApplicationDto,
} from './applications.dto';
import { UpdateCvApplicationDto } from './cv.dto';

/** Fields a PATCH clears with null. */
const OPTIONAL_FIELDS = [
  'job_title',
  'notes',
  'application_url',
  'contact_person',
  'follow_up_date',
  'priority',
  'source',
] as const;

/** Fields of required columns: a PATCH may leave them out, not null them. */
const REQUIRED_FIELDS = ['company_name', 'application_date', 'status'] as const;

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

  it.each([
    ['company_name', 201],
    ['job_title', 201],
    ['notes', 2001],
    ['application_url', 2049],
    ['contact_person', 201],
    ['source', 101],
  ])(
    'refuses %s over its length bound (%i characters)',
    async (field, length) => {
      await expect(
        create({
          company_name: 'Acme',
          application_date: '2026-10-01T00:00:00Z',
          [field]: 'x'.repeat(length),
        }),
      ).rejects.toThrow(BadRequestException);
    },
  );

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

  describe('POST with a posting', () => {
    const POSTING_ID = 'b2c3d4e5-f6a7-4901-8345-67890abcdef1';
    const date = { application_date: '2026-10-20' };

    it('takes no company name with a posting_id', async () => {
      await expect(
        create({ ...date, posting_id: POSTING_ID }),
      ).resolves.toMatchObject({ posting_id: POSTING_ID });
    });

    it('takes a company name with a posting_id', async () => {
      await expect(
        create({ ...date, posting_id: POSTING_ID, company_name: 'Globex' }),
      ).resolves.toMatchObject({ company_name: 'Globex' });
    });

    it.each([
      ['no company name and no posting_id', { ...date }],
      ['a company name of null', { ...date, company_name: null }],
      [
        'a company name of null, even with a posting_id',
        { ...date, posting_id: POSTING_ID, company_name: null },
      ],
      [
        'an empty company name, even with a posting_id',
        { ...date, posting_id: POSTING_ID, company_name: '' },
      ],
      ['a posting_id that is not a UUID', { ...date, posting_id: 'p-1' }],
    ])('refuses %s', async (_case, body) => {
      await expect(create(body)).rejects.toThrow(BadRequestException);
    });
  });

  describe('POST /applications/bulk', () => {
    const bulk = (body: Record<string, unknown>) =>
      pipe.transform(body, {
        type: 'body',
        metatype: BulkApplicationActionDto,
      });
    const ids = [CV_ID];

    const uuids = (count: number) =>
      Array.from(
        { length: count },
        (_, n) => `a1b2c3d4-e5f6-4890-9234-${String(n).padStart(12, '0')}`,
      );
    const hundredAndOne = uuids(101);

    it.each([
      ['a move with a status', { action: 'move', ids, status: 'REJECTED' }],
      ['a delete', { action: 'delete', ids }],
      ['exactly 100 ids', { action: 'delete', ids: uuids(100) }],
    ])('takes %s', async (_case, body) => {
      await expect(bulk(body)).resolves.toMatchObject(body);
    });

    it.each([
      ['a move without a status', { action: 'move', ids }],
      ['a move to null', { action: 'move', ids, status: null }],
      [
        'a move to an unknown status',
        { action: 'move', ids, status: 'GHOSTED' },
      ],
      ['a delete with a status', { action: 'delete', ids, status: 'REJECTED' }],
      ['an unknown action', { action: 'archive', ids }],
      ['no ids', { action: 'delete', ids: [] }],
      ['101 ids', { action: 'delete', ids: hundredAndOne }],
      ['a repeated id', { action: 'delete', ids: [CV_ID, CV_ID] }],
      ['an id that is not a UUID', { action: 'delete', ids: ['app-1'] }],
    ])('refuses %s', async (_case, body) => {
      await expect(bulk(body)).rejects.toThrow(BadRequestException);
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

  // The deprecated per-CV PATCH validates with UpdateCvApplicationDto, the
  // base of UpdateApplicationDto.
  describe.each([
    ['PATCH /applications/:id', UpdateApplicationDto],
    ['PATCH /cvs/:cvId/applications/:id', UpdateCvApplicationDto],
  ])('%s', (_route, metatype) => {
    const patch = (body: Record<string, unknown>) =>
      pipe.transform(body, { type: 'body', metatype });

    it.each(REQUIRED_FIELDS)('refuses %s null', async (field) => {
      await expect(patch({ [field]: null })).rejects.toThrow(
        BadRequestException,
      );
    });

    it.each(OPTIONAL_FIELDS)('takes %s null, to clear it', async (field) => {
      await expect(patch({ [field]: null })).resolves.toMatchObject({
        [field]: null,
      });
    });

    it('takes a body without the required fields', async () => {
      await expect(patch({ notes: 'Call back Monday' })).resolves.toMatchObject(
        { notes: 'Call back Monday' },
      );
    });

    it('takes the required fields with values', async () => {
      const body = {
        company_name: 'Globex',
        application_date: '2026-10-02T00:00:00Z',
        status: 'INTERVIEWING',
      };

      await expect(patch(body)).resolves.toMatchObject(body);
    });

    it.each([
      ['an empty company name', { company_name: '' }],
      ['an application date that is not a date', { application_date: 'soon' }],
      ['an unknown status', { status: 'GHOSTED' }],
      ['an unknown priority', { priority: 'URGENT' }],
    ])('still refuses %s', async (_case, body) => {
      await expect(patch(body)).rejects.toThrow(BadRequestException);
    });
  });
});
