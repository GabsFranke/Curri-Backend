import type { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { LoggerService } from '../logger/logger.service';
import { EmailService } from './email.service';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
  createTestAccount: jest.fn(),
  getTestMessageUrl: jest.fn(),
}));

const mocked = nodemailer as unknown as {
  createTransport: jest.Mock;
  getTestMessageUrl: jest.Mock;
};

describe('EmailService.sendGenericEmail', () => {
  const sendMail = jest.fn();
  let service: EmailService;

  beforeEach(() => {
    sendMail.mockResolvedValue({ messageId: '<id@example.com>' });
    mocked.createTransport.mockReturnValue({ sendMail });
    mocked.getTestMessageUrl.mockReturnValue(false);
    const config = {
      get: jest.fn((name: string, fallback?: unknown) =>
        name === 'EMAIL_SERVICE' ? 'smtp' : fallback,
      ),
    };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service = new EmailService(
      config as unknown as ConfigService,
      logger as unknown as LoggerService,
    );
  });

  it('sends the text and HTML to the recipient, from the configured sender', async () => {
    await expect(
      service.sendGenericEmail(
        'to@example.com',
        'Subject',
        'Text',
        '<p>Html</p>',
      ),
    ).resolves.toEqual({});

    expect(sendMail).toHaveBeenCalledWith({
      from: '"Curri" <noreply@curri.com>',
      to: 'to@example.com',
      subject: 'Subject',
      text: 'Text',
      html: '<p>Html</p>',
    });
  });

  it('passes attachments to sendMail, and none when there are none', async () => {
    const attachments = [
      {
        filename: 'page-1.jpg',
        content: Buffer.from('jpeg'),
        contentType: 'image/jpeg',
        cid: 'page-1@curri',
        contentDisposition: 'inline' as const,
      },
    ];

    await service.sendGenericEmail(
      'to@example.com',
      'Subject',
      'Text',
      '<p>Html</p>',
      attachments,
    );
    expect(sendMail).toHaveBeenLastCalledWith(
      expect.objectContaining({ attachments }),
    );

    await service.sendGenericEmail('to@example.com', 'S', 'T', 'H');
    expect(sendMail.mock.lastCall?.[0]).not.toHaveProperty('attachments');
  });

  it('returns the preview URL of a message sent through the test account', async () => {
    mocked.getTestMessageUrl.mockReturnValue(
      'https://ethereal.email/message/abc',
    );

    await expect(
      service.sendGenericEmail('to@example.com', 'Subject', 'Text', 'Html'),
    ).resolves.toEqual({ previewUrl: 'https://ethereal.email/message/abc' });
  });

  it('rethrows a failed send', async () => {
    const failure = new Error('connection refused');
    sendMail.mockRejectedValue(failure);

    await expect(
      service.sendGenericEmail('to@example.com', 'Subject', 'Text', 'Html'),
    ).rejects.toBe(failure);
  });
});
