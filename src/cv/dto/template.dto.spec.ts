import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTemplateDto, UpdateTemplateDto } from './template.dto';

describe('template DTOs', () => {
  describe('UpdateTemplateDto', () => {
    it('accepts style keys as styleIds (style ids are not UUIDs)', async () => {
      const dto = plainToInstance(UpdateTemplateDto, {
        name: 'Mine',
        styleIds: ['ats', 'modern'],
      });
      expect(await validate(dto)).toHaveLength(0);
    });

    it('rejects styleIds that is not an array', async () => {
      const dto = plainToInstance(UpdateTemplateDto, { styleIds: 'ats' });
      const errors = await validate(dto);
      expect(errors.map((e) => e.property)).toContain('styleIds');
    });

    it('rejects styleIds entries that are not strings', async () => {
      const dto = plainToInstance(UpdateTemplateDto, { styleIds: [1] });
      const errors = await validate(dto);
      expect(errors.map((e) => e.property)).toContain('styleIds');
    });
  });

  describe('CreateTemplateDto', () => {
    it('accepts style keys as styleIds', async () => {
      const dto = plainToInstance(CreateTemplateDto, {
        name: 'Mine',
        styleIds: ['ats'],
        style_variables: { typography: {}, colors: {}, layout: {} },
      });
      expect(await validate(dto)).toHaveLength(0);
    });
  });

  describe('requests through the global ValidationPipe', () => {
    // The pipe main.ts installs
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    });
    const body = (metatype: new () => object, value: object) =>
      pipe.transform(value, { type: 'body', metatype });
    const style_variables = { typography: {}, colors: {}, layout: {} };

    const refused: Array<[string, unknown]> = [
      ['is_public', true],
      ['layout_html', '<div></div>'],
      ['sections', { summary: '<p></p>' }],
      ['global_css', 'body { color: red }'],
      ['section_css', { summary: 'p { color: red }' }],
    ];

    it.each(refused)('refuses %s on create', async (field, value) => {
      await expect(
        body(CreateTemplateDto, {
          name: 'Mine',
          style_variables,
          [field]: value,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each(refused)('refuses %s on update', async (field, value) => {
      await expect(
        body(UpdateTemplateDto, { name: 'Mine', [field]: value }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts what the frontend sends on create', async () => {
      await expect(
        body(CreateTemplateDto, {
          name: 'Mine',
          description: 'A template',
          styleIds: ['ats'],
          style_variables,
          preview_image_url: 'ignored',
        }),
      ).resolves.toBeInstanceOf(CreateTemplateDto);
    });

    it('accepts what the frontend sends on update', async () => {
      await expect(
        body(UpdateTemplateDto, {
          name: 'Mine',
          description: 'A template',
          styleIds: ['ats'],
          style_variables,
          preview_image_url: 'ignored',
        }),
      ).resolves.toBeInstanceOf(UpdateTemplateDto);
    });
  });
});
