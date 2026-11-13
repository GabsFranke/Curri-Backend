import { Test, TestingModule } from '@nestjs/testing';
import { InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { BrowserPoolService } from './browser-pool.service';
import { LoggerService } from '../logger/logger.service';
import { StyleGenerationService } from './style-generation.service';
import * as puppeteer from 'puppeteer';
import * as sharp from 'sharp';

jest.mock('puppeteer');
jest.mock('sharp');

describe('ThumbnailGenerationService', () => {
  let module: TestingModule;
  let service: ThumbnailGenerationService;
  let configService: jest.Mocked<ConfigService>;
  let loggerService: jest.Mocked<LoggerService>;
  let styleGenerationService: jest.Mocked<StyleGenerationService>;

  const mockStyleVariables = {
    typography: {
      fontFamily: 'Arial',
      fontSize: '14px',
      lineHeight: '1.5',
    },
    colors: {
      primary: '#000000',
      secondary: '#666666',
      text: '#333333',
      background: '#ffffff',
    },
    layout: {
      spacing: '16px',
      margin: '20px',
      padding: '10px',
    },
  };

  const mockBaseCss = 'body { margin: 0; padding: 0; }';
  const mockHtmlContent = '<div>Test CV Content</div>';

  beforeEach(async () => {
    const mockLogger = {
      setPath: jest.fn(),
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
    };

    const mockConfig = {
      get: jest.fn(),
    };

    const mockStyleGeneration = {
      generateCompleteCSS: jest.fn(),
      isValidStyleVariables: jest.fn(),
    };

    module = await Test.createTestingModule({
      providers: [
        ThumbnailGenerationService,
        // The real pool over the mocked puppeteer: these tests also cover it.
        BrowserPoolService,
        {
          provide: ConfigService,
          useValue: mockConfig,
        },
        {
          provide: LoggerService,
          useValue: mockLogger,
        },
        {
          provide: StyleGenerationService,
          useValue: mockStyleGeneration,
        },
      ],
    }).compile();

    service = module.get<ThumbnailGenerationService>(
      ThumbnailGenerationService,
    );
    configService = module.get(ConfigService);
    loggerService = module.get(LoggerService);
    styleGenerationService = module.get(StyleGenerationService);
  });

  afterEach(async () => {
    await module.close();
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateThumbnail', () => {
    let mockBrowser: jest.Mocked<puppeteer.Browser>;
    let mockPage: jest.Mocked<puppeteer.Page>;
    let mockContext: { newPage: jest.Mock; close: jest.Mock };
    let mockSharpInstance: any;

    beforeEach(() => {
      mockPage = {
        setJavaScriptEnabled: jest.fn().mockResolvedValue(undefined),
        setOfflineMode: jest.fn().mockResolvedValue(undefined),
        setRequestInterception: jest.fn().mockResolvedValue(undefined),
        on: jest.fn(),
        setViewport: jest.fn().mockResolvedValue(undefined),
        setContent: jest.fn().mockResolvedValue(undefined),
        emulateMediaType: jest.fn().mockResolvedValue(undefined),
        evaluate: jest.fn().mockResolvedValue(undefined),
        screenshot: jest.fn().mockResolvedValue(Buffer.from('mock-screenshot')),
        close: jest.fn().mockResolvedValue(undefined),
      } as any;

      mockContext = {
        newPage: jest.fn().mockResolvedValue(mockPage),
        close: jest.fn().mockResolvedValue(undefined),
      };
      mockBrowser = {
        connected: true,
        createBrowserContext: jest.fn().mockResolvedValue(mockContext),
        process: jest.fn().mockReturnValue(null),
        close: jest.fn().mockResolvedValue(undefined),
        on: jest.fn(),
        off: jest.fn(),
      } as any;

      (puppeteer.launch as jest.Mock).mockResolvedValue(mockBrowser);

      mockSharpInstance = {
        resize: jest.fn().mockReturnThis(),
        sharpen: jest.fn().mockReturnThis(),
        jpeg: jest.fn().mockReturnThis(),
        webp: jest.fn().mockReturnThis(),
        toBuffer: jest.fn().mockResolvedValue(Buffer.from('mock-jpeg')),
      };

      (sharp as any).mockReturnValue(mockSharpInstance);

      styleGenerationService.generateCompleteCSS.mockReturnValue(
        'body { color: red; }',
      );
    });

    it('should generate thumbnail successfully', async () => {
      const result = await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(result).toBeInstanceOf(Buffer);
      expect(result.toString()).toBe('mock-jpeg');
      expect(puppeteer.launch).toHaveBeenCalledWith(
        expect.objectContaining({
          headless: true,
          args: expect.arrayContaining(['--no-sandbox']),
        }),
      );
      expect(mockPage.setViewport).toHaveBeenCalledWith({
        width: 794,
        height: 1123,
        deviceScaleFactor: 2,
      });
      expect(mockContext.close).toHaveBeenCalled();
    });

    it('locks the page down before loading the template', async () => {
      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(mockPage.setJavaScriptEnabled).toHaveBeenCalledWith(false);
      expect(mockPage.setOfflineMode).toHaveBeenCalledWith(true);
      expect(mockPage.setRequestInterception).toHaveBeenCalledWith(true);
      expect(mockPage.on).toHaveBeenCalledWith('request', expect.any(Function));
      expect(
        mockPage.setRequestInterception.mock.invocationCallOrder[0],
      ).toBeLessThan(mockPage.setContent.mock.invocationCallOrder[0]);
    });

    it('should use custom executable path if provided', async () => {
      const customPath = '/custom/chrome/path';
      configService.get.mockReturnValue(customPath);

      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(puppeteer.launch).toHaveBeenCalledWith(
        expect.objectContaining({
          executablePath: customPath,
        }),
      );
      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining(customPath),
      );
    });

    it('should fallback to base CSS if style generation fails', async () => {
      styleGenerationService.generateCompleteCSS.mockImplementation(() => {
        throw new Error('CSS generation failed');
      });

      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(loggerService.error).toHaveBeenCalledWith(
        'Failed to generate CSS string from StyleVariables.',
        expect.any(String),
      );
      expect(mockPage.setContent).toHaveBeenCalledWith(
        expect.stringContaining(mockBaseCss),
        expect.any(Object),
      );
    });

    it('should wait for fonts to load before screenshot', async () => {
      const mockEvaluate = jest.fn().mockResolvedValue(undefined);
      mockPage.evaluate = mockEvaluate;

      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(mockEvaluate).toHaveBeenCalledWith(expect.any(Function));
    });

    it('should resize screenshot with high-quality settings', async () => {
      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(mockSharpInstance.resize).toHaveBeenCalledWith(600, 848, {
        kernel: 'lanczos3',
        fit: 'cover',
        position: 'top',
      });
      expect(mockSharpInstance.sharpen).toHaveBeenCalledWith({
        sigma: 0.8,
        m1: 1.0,
        m2: 0.5,
      });
      expect(mockSharpInstance.jpeg).toHaveBeenCalledWith({
        quality: 100,
        chromaSubsampling: '4:4:4',
        mozjpeg: true,
        optimizeScans: true,
        trellisQuantisation: true,
        overshootDeringing: true,
      });
    });

    it('saves a WebP at the size and quality asked for, without the JPEG settings', async () => {
      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
        { width: 160, height: 226, format: 'webp', quality: 60 },
      );

      expect(mockSharpInstance.resize).toHaveBeenCalledWith(160, 226, {
        kernel: 'lanczos3',
        fit: 'cover',
        position: 'top',
      });
      expect(mockSharpInstance.webp).toHaveBeenCalledWith({
        quality: 60,
        effort: 5,
      });
      expect(mockSharpInstance.jpeg).not.toHaveBeenCalled();
    });

    it('should close the page even if error occurs', async () => {
      mockPage.screenshot.mockRejectedValue(new Error('Screenshot failed'));

      await expect(
        service.generateThumbnail(
          mockHtmlContent,
          mockStyleVariables,
          mockBaseCss,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(mockContext.close).toHaveBeenCalled();
    });

    it('should throw InternalServerErrorException on puppeteer error', async () => {
      const errorMessage = 'Puppeteer launch failed';
      (puppeteer.launch as jest.Mock).mockRejectedValue(
        new Error(errorMessage),
      );

      await expect(
        service.generateThumbnail(
          mockHtmlContent,
          mockStyleVariables,
          mockBaseCss,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining(errorMessage),
        expect.any(String),
      );
    });

    it("keeps the browser's error text out of the response", async () => {
      (puppeteer.launch as jest.Mock).mockRejectedValue(
        new Error('Puppeteer launch failed at /usr/bin/chrome'),
      );

      await expect(
        service.generateThumbnail(
          mockHtmlContent,
          mockStyleVariables,
          mockBaseCss,
        ),
      ).rejects.toThrow('Could not generate the thumbnail. Try again.');
    });

    it('should throw InternalServerErrorException on sharp error', async () => {
      mockSharpInstance.toBuffer.mockRejectedValue(
        new Error('Sharp processing failed'),
      );

      await expect(
        service.generateThumbnail(
          mockHtmlContent,
          mockStyleVariables,
          mockBaseCss,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(mockContext.close).toHaveBeenCalled();
    });

    it('should set content with optimized rendering styles', async () => {
      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(mockPage.setContent).toHaveBeenCalledWith(
        expect.stringContaining('-webkit-print-color-adjust: exact'),
        expect.objectContaining({ waitUntil: 'domcontentloaded' }),
      );
      expect(mockPage.setContent).toHaveBeenCalledWith(
        expect.stringContaining('text-rendering: optimizeLegibility'),
        expect.any(Object),
      );
    });

    it('should log size reduction information', async () => {
      const screenshotSize = 1000;
      const jpegSize = 300;
      mockPage.screenshot.mockResolvedValue(Buffer.alloc(screenshotSize));
      mockSharpInstance.toBuffer.mockResolvedValue(Buffer.alloc(jpegSize));

      await service.generateThumbnail(
        mockHtmlContent,
        mockStyleVariables,
        mockBaseCss,
      );

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('70% reduction'),
      );
    });
  });
});
