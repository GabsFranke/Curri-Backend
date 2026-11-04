import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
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
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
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

  it('answers with null, then the photo as a data URI', async () => {
    const get = () =>
      request(app.getHttpServer()).get('/api/v1/users/me/photo').expect(200);

    expect((await get()).body).toEqual({ photo: null });

    prisma.appUser.findUnique.mockResolvedValue({ photo_storage_key: 'k.jpg' });
    storage.read.mockResolvedValue(Buffer.from('jpeg'));

    expect((await get()).body).toEqual({
      photo: `data:image/jpeg;base64,${Buffer.from('jpeg').toString('base64')}`,
    });
    expect(prisma.appUser.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { auth0_user_id: USER } }),
    );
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
      data: { photo_storage_key: null },
    });
    expect(storage.delete).toHaveBeenCalledWith(
      'users/auth0_route-user/photos/a.jpg',
    );
  });
});
