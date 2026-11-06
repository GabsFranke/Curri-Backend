import 'reflect-metadata';
import { ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { ThumbnailController } from './thumbnail.controller';

describe('ThumbnailController', () => {
  it.each(['getCvThumbnail', 'getTemplateThumbnail'])(
    'checks the :id of %s as a UUID before it reaches a file path',
    (handler) => {
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        ThumbnailController,
        handler,
      ) as Record<string, { data?: string; pipes: unknown[] }>;
      const id = Object.values(args).find((arg) => arg.data === 'id');

      expect(id?.pipes).toContain(ParseUUIDPipe);
    },
  );
});
