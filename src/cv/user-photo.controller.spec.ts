import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import sharp from 'sharp';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { UserPhotoController } from './user-photo.controller';
import { UserPhotoService } from './user-photo.service';

const USER = 'auth0|route-user';

describe('UserPhotoController (HTTP multipart)', () => {
  let app: INestApplication;
  let storage: { upload: jest.Mock; delete: jest.Mock; read: jest.Mock };
  let prisma: {
    appUser: { findUnique: jest.Mock; update: jest.Mock };
    cvMetadata: { findMany: jest.Mock; updateMany: jest.Mock };
  };

  beforeEach(async () => {
    storage = {
      upload: jest.fn().mockResolvedValue({ path: 'p', url: 'u' }),
      delete: jest.fn().mockResolvedValue(undefined),
      read: jest.fn(),
    };
    prisma = {
      appUser: {
        findUnique: jest.fn().mockResolvedValue({ photo_storage_key: null }),
        update: jest.fn().mockResolvedValue({}),
      },
      cvMetadata: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([])],
      controllers: [UserPhotoController],
      providers: [
        {
          provide: UserPhotoService,
          useValue: new UserPhotoService(
            prisma as never,
            storage as never,
            { warn: jest.fn() } as never,
          ),
        },
      ],
    })
      .overrideGuard(AuthGuard('jwt'))
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => Record<string, unknown> };
        }) => {
          context.switchToHttp().getRequest().user = { auth0_user_id: USER };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const post = () =>
    request(app.getHttpServer()).post('/api/v1/users/me/photo');

  it('answers 201 with the stored key for a valid image', async () => {
    const png = await sharp({
      create: { width: 50, height: 50, channels: 3, background: '#aa3333' },
    })
      .png()
      .toBuffer();

    const res = await post()
      .attach('photo', png, { filename: 'me.png', contentType: 'image/png' })
      .expect(201);

    expect(res.body.photo_storage_key).toMatch(
      /^users\/auth0_route-user\/photos\/[0-9a-f-]{36}\.jpg$/,
    );
    expect(storage.upload).toHaveBeenCalledTimes(1);
  });

  const png = () =>
    sharp({
      create: { width: 50, height: 50, channels: 3, background: '#aa3333' },
    })
      .png()
      .toBuffer();

  it('answers 400 for an extra text field, and stores nothing', async () => {
    await post()
      .field('note', 'x'.repeat(1000))
      .attach('photo', await png(), {
        filename: 'me.png',
        contentType: 'image/png',
      })
      .expect(400);

    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('answers 400 for a second file', async () => {
    await post()
      .attach('photo', await png(), {
        filename: 'me.png',
        contentType: 'image/png',
      })
      .attach('other', await png(), {
        filename: 'other.png',
        contentType: 'image/png',
      })
      .expect(400);

    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('limits uploads to 10 a minute per user', async () => {
    for (let i = 0; i < 10; i++) {
      await post().attach('photo', Buffer.from('nope'), 'me.jpg').expect(400);
    }

    await post().attach('photo', Buffer.from('nope'), 'me.jpg').expect(429);
  });

  it('answers 400 for a file over 5 MB, not 413', async () => {
    await post()
      .attach('photo', Buffer.alloc(20 * 1024 * 1024), {
        filename: 'big.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);

    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('answers 400 for a file that is not an image, whatever it claims', async () => {
    const res = await post()
      .attach('photo', Buffer.from('<?php echo 1;'), {
        filename: 'me.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);

    expect(JSON.stringify(res.body)).toContain(
      'The photo must be a JPEG, PNG or WebP image',
    );
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('answers 400 without a file', async () => {
    await post().field('note', 'no file here').expect(400);

    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('answers with nulls, then the cropped photo, the original and the focus', async () => {
    const get = () =>
      request(app.getHttpServer()).get('/api/v1/users/me/photo').expect(200);

    expect((await get()).body).toEqual({
      photo: null,
      original: null,
      focus: null,
    });

    const stored = await sharp({
      create: { width: 200, height: 100, channels: 3, background: '#3366aa' },
    })
      .jpeg()
      .toBuffer();
    prisma.appUser.findUnique.mockResolvedValue({
      photo_storage_key: 'k.jpg',
      photo_focus: { x: 0.25, y: 0.5, zoom: 2 },
    });
    storage.read.mockResolvedValue(stored);

    const { body } = await get();

    expect(body.original).toBe(
      `data:image/jpeg;base64,${stored.toString('base64')}`,
    );
    expect(body.focus).toEqual({ x: 0.25, y: 0.5, zoom: 2 });
    const cropped = await sharp(
      Buffer.from(body.photo.split(',')[1], 'base64'),
    ).metadata();
    expect([cropped.width, cropped.height]).toEqual([50, 50]);
    expect(prisma.appUser.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { auth0_user_id: USER } }),
    );
  });

  describe('PATCH focus', () => {
    const patch = () =>
      request(app.getHttpServer()).patch('/api/v1/users/me/photo/focus');
    const hasPhoto = () =>
      prisma.appUser.findUnique.mockResolvedValue({
        photo_storage_key: 'k.jpg',
        photo_focus: null,
      });

    it('saves a valid focus and answers with it', async () => {
      hasPhoto();

      const res = await patch().send({ x: 0.4, y: 0.3, zoom: 2 }).expect(200);

      expect(res.body).toEqual({ focus: { x: 0.4, y: 0.3, zoom: 2 } });
      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        data: { photo_focus: { x: 0.4, y: 0.3, zoom: 2 } },
      });
    });

    it.each([
      ['x below 0.05', { x: 0.04, y: 0.5, zoom: 1 }],
      ['x above 0.95', { x: 0.96, y: 0.5, zoom: 1 }],
      ['y below 0.05', { x: 0.5, y: 0, zoom: 1 }],
      ['y above 0.95', { x: 0.5, y: 1, zoom: 1 }],
      ['zoom below 1', { x: 0.5, y: 0.5, zoom: 0.9 }],
      ['zoom above 3', { x: 0.5, y: 0.5, zoom: 3.1 }],
      ['a missing zoom', { x: 0.5, y: 0.5 }],
      ['a text x', { x: 'left', y: 0.5, zoom: 1 }],
      ['an extra property', { x: 0.5, y: 0.5, zoom: 1, rotate: 90 }],
    ])('answers 400 for %s', async (_name, body) => {
      hasPhoto();

      await patch().send(body).expect(400);

      expect(prisma.appUser.update).not.toHaveBeenCalled();
    });

    it('accepts the limits of the ranges', async () => {
      hasPhoto();

      await patch().send({ x: 0.05, y: 0.95, zoom: 3 }).expect(200);
      await patch().send({ x: 0.95, y: 0.05, zoom: 1 }).expect(200);
    });

    it('answers 400 when there is no photo', async () => {
      const res = await patch().send({ x: 0.5, y: 0.5, zoom: 1 }).expect(400);

      expect(JSON.stringify(res.body)).toContain('There is no photo to frame');
      expect(prisma.appUser.update).not.toHaveBeenCalled();
    });

    it('limits saves to 60 a minute per user', async () => {
      hasPhoto();
      for (let i = 0; i < 60; i++) {
        await patch().send({ x: 0.5, y: 0.5, zoom: 1 }).expect(200);
      }

      await patch().send({ x: 0.5, y: 0.5, zoom: 1 }).expect(429);
    });
  });

  it('answers 204 to a delete, with or without a photo', async () => {
    await request(app.getHttpServer())
      .delete('/api/v1/users/me/photo')
      .expect(204);
    expect(prisma.appUser.update).not.toHaveBeenCalled();

    prisma.appUser.findUnique.mockResolvedValue({
      photo_storage_key: 'users/auth0_route-user/photos/a.jpg',
    });
    await request(app.getHttpServer())
      .delete('/api/v1/users/me/photo')
      .expect(204);
    expect(prisma.appUser.update).toHaveBeenCalledWith({
      where: { auth0_user_id: USER },
      data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
    });
    expect(storage.delete).toHaveBeenCalledWith(
      'users/auth0_route-user/photos/a.jpg',
    );
  });
});
