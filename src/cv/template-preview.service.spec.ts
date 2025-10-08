import { Test, TestingModule } from '@nestjs/testing';
import { TemplatePreviewService } from './template-preview.service';
import { ConfigService } from '@nestjs/config';
import { StyleGenerationService } from './style-generation.service';
import { TemplatesService } from './templates.service';
import { HandlebarsService } from './handlebars.service';
import { DetailedTemplateDto } from './dto/template.dto';
import { modernProfessionalV1Data } from '../../prisma/seed_data/templates/modern-professional-v1';
import * as puppeteer from 'puppeteer';

// Mock Puppeteer
jest.mock('puppeteer', () => ({
  launch: jest.fn().mockResolvedValue({
    newPage: jest.fn().mockResolvedValue({
      setViewport: jest.fn().mockResolvedValue(undefined),
      setContent: jest.fn().mockResolvedValue(undefined),
      screenshot: jest.fn().mockResolvedValue(Buffer.from('test-screenshot')),
    }),
    close: jest.fn().mockResolvedValue(undefined),
  }),
}));

describe('TemplatePreviewService', () => {
  let service: TemplatePreviewService;
  let templatesService: TemplatesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplatePreviewService,
        ConfigService,
        {
          provide: StyleGenerationService,
          useValue: {
            generateCssFromVariables: jest.fn().mockReturnValue(''),
          },
        },
        {
          provide: TemplatesService,
          useValue: {
            getTemplateById: jest.fn(),
          },
        },
        {
          provide: HandlebarsService,
          useValue: {
            compile: jest.fn().mockImplementation((html: string) => html),
          },
        },
      ],
    }).compile();

    service = module.get<TemplatePreviewService>(TemplatePreviewService);
    templatesService = module.get<TemplatesService>(TemplatesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateTemplatePreview', () => {
    it('should generate a template preview', async () => {
      const template: DetailedTemplateDto = {
        id: '1',
        ...modernProfessionalV1Data,
        styleIds: ['1'],
        preview_image_url: null,
        created_at: new Date(),
        updated_at: new Date(),
      };

      const result = await service.generateTemplatePreview(template);

      expect(result).toBe(Buffer.from('test-screenshot').toString('base64'));
      expect(puppeteer.launch).toHaveBeenCalled();
    });
  });

  describe('generateTemplatePreviewById', () => {
    it('should call generateTemplatePreview with the fetched template', async () => {
      const templateId = 'test-id';
      const template: DetailedTemplateDto = {
        id: templateId,
        ...modernProfessionalV1Data,
        styleIds: ['1'],
        preview_image_url: null,
        created_at: new Date(),
        updated_at: new Date(),
      };

      const getTemplateByIdSpy = jest
        .spyOn(templatesService, 'getTemplateById')
        .mockResolvedValue(template);
      const generatePreviewSpy = jest
        .spyOn(service, 'generateTemplatePreview')
        .mockResolvedValue('base64-string');

      await service.generateTemplatePreviewById(templateId);

      expect(getTemplateByIdSpy).toHaveBeenCalledWith(templateId);
      expect(generatePreviewSpy).toHaveBeenCalledWith(template);
    });
  });
});
