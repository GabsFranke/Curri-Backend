import { InternalServerErrorException } from '@nestjs/common';
import { PdfGenerationService } from './pdf-generation.service';

describe('PdfGenerationService', () => {
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const styles = { generatePdfCSS: jest.fn(() => '') };
  const browserPool = { withPage: jest.fn() };
  const service = new PdfGenerationService(
    logger as never,
    styles as never,
    browserPool as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it("keeps the browser's error text out of the response and in the log", async () => {
    browserPool.withPage.mockRejectedValue(
      new Error('Protocol error (Page.printToPDF): Target closed at /tmp/x'),
    );

    const failed = service.generatePdf('<p>CV</p>', {} as never, '');

    await expect(failed).rejects.toThrow(InternalServerErrorException);
    await expect(failed).rejects.toThrow(
      'Could not generate the PDF. Try again.',
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Target closed'),
      expect.any(String),
    );
  });

  it('waits for the fonts, not for network idle, which an offline page always sits out for 500 ms', async () => {
    const page = {
      setContent: jest.fn(),
      waitForNetworkIdle: jest.fn(),
      evaluate: jest.fn().mockResolvedValue(false),
      emulateMediaType: jest.fn(),
      pdf: jest.fn().mockResolvedValue(Buffer.from('%PDF')),
    };
    browserPool.withPage.mockImplementation(
      (run: (page: unknown) => Promise<Buffer>) => run(page),
    );

    await service.generatePdf('<p>CV</p>', {} as never, '');

    expect(page.waitForNetworkIdle).not.toHaveBeenCalled();
    expect(page.evaluate).toHaveBeenCalled();
    expect(page.pdf).toHaveBeenCalledTimes(1);
  });
});
