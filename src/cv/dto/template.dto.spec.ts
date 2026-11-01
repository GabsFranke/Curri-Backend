import 'reflect-metadata';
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
});
