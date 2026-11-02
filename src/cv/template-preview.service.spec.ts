import { TemplatePreviewService } from './template-preview.service';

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
  return { service, templatesService, pdfGenerationService, variables, pdf };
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
});
