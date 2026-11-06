import {
  Body,
  Controller,
  type INestApplication,
  PayloadTooLargeException,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsObject, IsOptional, IsString } from 'class-validator';
import request from 'supertest';
import {
  BoundedValidationPipe,
  MAX_KEYS_PER_OBJECT,
} from './bounded-validation.pipe';

class NoteDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsObject()
  details?: Record<string, unknown>;
}

// The options of main.ts
const newPipe = () =>
  new BoundedValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  });

const wide = (keys: number) =>
  Object.fromEntries(Array.from({ length: keys }, (_, i) => [`k${i}`, 1]));

describe('BoundedValidationPipe', () => {
  const body = { type: 'body', metatype: NoteDto } as const;

  it('validates and transforms an ordinary body as ValidationPipe does', async () => {
    const result = await newPipe().transform(
      { title: 'a', details: { b: [{ c: 1 }] } },
      body,
    );
    expect(result).toBeInstanceOf(NoteDto);
    expect(result).toEqual({ title: 'a', details: { b: [{ c: 1 }] } });
  });

  it('still refuses what ValidationPipe refuses', async () => {
    await expect(
      newPipe().transform({ title: 1, other: 2 }, body),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('accepts an object at the limit', async () => {
    const details = wide(MAX_KEYS_PER_OBJECT);
    const result = await newPipe().transform({ details }, body);
    expect(result).toEqual({ details });
  });

  it.each([
    ['at the top', wide(MAX_KEYS_PER_OBJECT + 1)],
    ['nested in an object', { details: { a: wide(MAX_KEYS_PER_OBJECT + 1) } }],
    [
      'nested in arrays',
      { details: { a: [[1, 'b', null, wide(MAX_KEYS_PER_OBJECT + 1)]] } },
    ],
  ])('refuses an object over the limit %s', async (_where, value) => {
    await expect(newPipe().transform(value, body)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
  });

  it('refuses a very wide object at once, where ValidationPipe takes seconds', async () => {
    const value = wide(100_000);
    const started = Date.now();
    await expect(newPipe().transform(value, body)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('finds a wide object under nesting deeper than the call stack', async () => {
    let value: unknown = wide(MAX_KEYS_PER_OBJECT + 1);
    for (let i = 0; i < 200_000; i++) value = { a: value };
    await expect(newPipe().transform(value, body)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
  });

  it('accepts a long array: the limit is on the keys of an object', async () => {
    const list = Array.from({ length: 100_000 }, () => 1);
    const result = await newPipe().transform({ details: { list } }, body);
    expect(result).toEqual({ details: { list } });
  });

  it('leaves a value it does not validate alone, as ValidationPipe does', async () => {
    const value = wide(MAX_KEYS_PER_OBJECT + 1);
    await expect(
      newPipe().transform(value, { type: 'body', metatype: Object }),
    ).resolves.toBe(value);
  });
});

@Controller('notes')
class NotesController {
  @Post('json')
  json(@Body() dto: NoteDto) {
    return { title: dto.title };
  }

  // Multer reads the fields after any middleware has run, with no limit on how many
  @Post('multipart')
  @UseInterceptors(FileFieldsInterceptor([{ name: 'file', maxCount: 1 }]))
  multipart(@Body() dto: NoteDto) {
    return { title: dto.title };
  }
}

describe('BoundedValidationPipe as the global pipe (HTTP)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [NotesController],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(newPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts ordinary JSON and multipart bodies', async () => {
    const json = await request(app.getHttpServer())
      .post('/notes/json')
      .send({ title: 'a' });
    expect(json.status).toBe(201);
    expect(json.body).toEqual({ title: 'a' });

    const multipart = await request(app.getHttpServer())
      .post('/notes/multipart')
      .field('title', 'a');
    expect(multipart.status).toBe(201);
    expect(multipart.body).toEqual({ title: 'a' });
  });

  it('answers 413 to JSON with too many keys', async () => {
    const response = await request(app.getHttpServer())
      .post('/notes/json')
      .send(wide(MAX_KEYS_PER_OBJECT + 1));
    expect(response.status).toBe(413);
  });

  it('answers 413 to multipart with too many fields', async () => {
    let call = request(app.getHttpServer()).post('/notes/multipart');
    for (const key of Object.keys(wide(MAX_KEYS_PER_OBJECT + 1))) {
      call = call.field(key, '1');
    }
    const response = await call;
    expect(response.status).toBe(413);
  });
});
