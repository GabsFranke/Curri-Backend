import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import {
  SCENE_RUNTIME_CACHE_CONTROL,
  SceneRuntimeController,
} from './scene-runtime.controller';
import { sceneRuntimeVersion } from './scene-runtime/scene-runtime';

const THREE_BUILD = path.dirname(require.resolve('three'));
const FILES = ['runner.js', 'three.module.js', 'three.core.js'];
const fileText = (name: string) =>
  fs
    .readFileSync(
      path.join(
        name === 'runner.js' ? __dirname + '/scene-runtime' : THREE_BUILD,
        name,
      ),
    )
    .toString('utf8');

describe('SceneRuntimeController (HTTP)', () => {
  let app: INestApplication;
  const version = sceneRuntimeVersion();
  const url = (file: string, v = version) =>
    `/api/v1/public/scene-runtime/${v}/${file}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SceneRuntimeController],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    app.setGlobalPrefix('api/v1');
    // As main.ts does: it sets its own Allow-Origin before the route runs
    app.enableCors({
      origin: 'http://localhost:3000',
      credentials: true,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('has a 16 character hex version', () => {
    expect(version).toMatch(/^[0-9a-f]{16}$/);
  });

  it.each(FILES)(
    'serves %s without a login, as plain bytes by default',
    async (file) => {
      const res = await request(app.getHttpServer())
        .get(url(file))
        .set('Accept-Encoding', 'identity')
        .set('Origin', 'null')
        .expect(200);

      expect(res.headers['content-type']).toBe(
        'text/javascript; charset=utf-8',
      );
      expect(res.headers['access-control-allow-origin']).toBe('*');
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      expect(res.headers['cache-control']).toBe(SCENE_RUNTIME_CACHE_CONTROL);
      expect(res.headers['cache-control']).toBe(
        'public, max-age=31536000, immutable',
      );
      expect(res.headers['vary']).toMatch(/Accept-Encoding/);
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.text).toBe(fileText(file));
    },
  );

  it.each(FILES)(
    'serves %s gzipped when the client accepts it',
    async (file) => {
      const res = await request(app.getHttpServer())
        .get(url(file))
        .set('Accept-Encoding', 'gzip')
        .expect(200);

      expect(res.headers['content-encoding']).toBe('gzip');
      expect(res.headers['vary']).toMatch(/Accept-Encoding/);
      expect(res.headers['content-type']).toBe(
        'text/javascript; charset=utf-8',
      );
      // supertest unzips the body
      expect(res.text).toBe(fileText(file));
    },
  );

  it('sends plain bytes when gzip is refused with q=0', async () => {
    const res = await request(app.getHttpServer())
      .get(url('runner.js'))
      .set('Accept-Encoding', 'gzip;q=0')
      .expect(200);

    expect(res.headers['content-encoding']).toBeUndefined();
  });

  it.each([
    ['..%2Fpackage.json'],
    ['three.cjs'],
    ['scene.js'],
    ['runner.js.map'],
    ['three.module.min.js'],
  ])('answers 404 for the file %s', async (file) => {
    await request(app.getHttpServer()).get(url(file)).expect(404);
  });

  it('answers 404 for a version that is not the current one', async () => {
    await request(app.getHttpServer())
      .get(url('runner.js', '0000000000000000'))
      .expect(404);
    await request(app.getHttpServer())
      .get(url('runner.js', 'latest'))
      .expect(404);
  });

  it('answers 404 without a version', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/public/scene-runtime/runner.js')
      .expect(404);
  });
});
