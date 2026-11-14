import sharp from 'sharp';
import { TemplatePreviewService } from './template-preview.service';

const SAMPLE_CV = { about_me: { full_name: 'Maya Chen' } };

const mockGetScreenshot = jest.fn();
const mockDestroy = jest.fn().mockResolvedValue(undefined);
const mockCtor = jest.fn();

jest.mock('pdf-parse', () => ({
  PDFParse: class {
    constructor(options: unknown) {
      mockCtor(options);
    }
    getScreenshot = mockGetScreenshot;
    destroy = mockDestroy;
  },
}));

function setup(valid = true) {
  const variables = { layout: { page: {} } };
  const templatesService = {
    composeTemplate: jest
      .fn()
      .mockResolvedValue({ html: '<p>{{x}}</p>', css: 'full', variables }),
    getBaseCss: jest.fn().mockResolvedValue('base'),
    readPageImageKeys: jest.fn().mockResolvedValue(['old-1']),
    storePageImages: jest.fn().mockResolvedValue(undefined),
    sampleCv: jest.fn().mockResolvedValue(SAMPLE_CV),
  };
  const pdf = Buffer.from('pdf');
  const pdfGenerationService = {
    generatePdf: jest.fn().mockResolvedValue(pdf),
  };
  const handlebarsService = {
    compile: jest.fn().mockReturnValue('<p>hi</p>'),
  };
  const styleGenerationService = {
    isValidStyleVariables: jest.fn().mockReturnValue(valid),
  };
  const service = new TemplatePreviewService(
    styleGenerationService as never,
    templatesService as never,
    handlebarsService as never,
    pdfGenerationService as never,
  );
  return {
    service,
    templatesService,
    pdfGenerationService,
    handlebarsService,
    variables,
    pdf,
  };
}

describe('TemplatePreviewService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders the export PDF and returns its pages in order', async () => {
    const { service, templatesService, pdfGenerationService, variables, pdf } =
      setup();
    const page1 = new Uint8Array([1]);
    const page2 = new Uint8Array([2]);
    mockGetScreenshot.mockResolvedValue({
      pages: [{ data: page1 }, { data: page2 }],
    });

    const pages = await service.generateTemplatePreviewById('tpl');

    expect(pages).toEqual([page1, page2]);
    expect(templatesService.getBaseCss).toHaveBeenCalledWith('tpl');
    expect(pdfGenerationService.generatePdf).toHaveBeenCalledWith(
      '<p>hi</p>',
      variables,
      'base',
    );
    expect(mockCtor).toHaveBeenCalledWith({ data: pdf });
    expect(mockGetScreenshot).toHaveBeenCalledWith(
      expect.objectContaining({ desiredWidth: 794 }),
    );
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  });

  it('closes the parser when the screenshot fails', async () => {
    const { service } = setup();
    mockGetScreenshot.mockRejectedValue(new Error('canvas'));

    await expect(service.generateTemplatePreviewById('tpl')).rejects.toThrow(
      'canvas',
    );
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid style variables without rendering', async () => {
    const { service, pdfGenerationService } = setup(false);

    await expect(service.generateTemplatePreviewById('tpl')).rejects.toThrow(
      'style variables',
    );
    expect(pdfGenerationService.generatePdf).not.toHaveBeenCalled();
  });

  describe('generateAndStorePageImages', () => {
    const png = (color: string) =>
      sharp({
        create: {
          width: 40,
          height: 56,
          channels: 3,
          background: color,
        },
      })
        .png()
        .toBuffer();

    it("renders the first two pages of the template's sample CV 1200 wide and stores them as WebP over the keys it read", async () => {
      const {
        service,
        templatesService,
        pdfGenerationService,
        handlebarsService,
      } = setup();
      mockGetScreenshot.mockResolvedValue({
        pages: [
          { data: await png('#fff') },
          { data: await png('#eee') },
          { data: await png('#ddd') },
        ],
      });

      await service.generateAndStorePageImages('tpl');

      expect(mockGetScreenshot).toHaveBeenCalledWith(
        expect.objectContaining({ desiredWidth: 1200, partial: [1, 2] }),
      );
      expect(pdfGenerationService.generatePdf).toHaveBeenCalledTimes(1);
      expect(templatesService.sampleCv).toHaveBeenCalledWith('tpl', {
        locale: undefined,
      });
      expect(handlebarsService.compile.mock.calls[0][1]).toBe(SAMPLE_CV);
      const [id, images, previous] =
        templatesService.storePageImages.mock.calls[0];
      expect(id).toBe('tpl');
      expect(previous).toEqual(['old-1']);
      // Two pages even if the PDF gave more, each a WebP
      expect(images).toHaveLength(2);
      for (const image of images as Buffer[]) {
        expect((await sharp(image).metadata()).format).toBe('webp');
      }
      // The keys are read before the render starts
      expect(
        templatesService.readPageImageKeys.mock.invocationCallOrder[0],
      ).toBeLessThan(
        pdfGenerationService.generatePdf.mock.invocationCallOrder[0],
      );
    });

    it('stores nothing when the render fails', async () => {
      const { service, templatesService } = setup();
      mockGetScreenshot.mockRejectedValue(new Error('canvas'));

      await expect(service.generateAndStorePageImages('tpl')).rejects.toThrow(
        'canvas',
      );
      expect(templatesService.storePageImages).not.toHaveBeenCalled();
    });
  });
});
