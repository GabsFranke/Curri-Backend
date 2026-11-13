import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import * as nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  private transporter: nodemailer.Transporter;
  private fromEmail: string;
  private fromName: string;

  constructor(
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.fromEmail = this.configService.get<string>(
      'EMAIL_FROM',
      'noreply@curri.com',
    );
    this.fromName = this.configService.get<string>('EMAIL_FROM_NAME', 'Curri');

    // Initialize transporter based on environment
    const emailService = this.configService.get<string>('EMAIL_SERVICE');

    if (emailService === 'smtp') {
      // SMTP configuration
      this.transporter = nodemailer.createTransport({
        host: this.configService.get<string>('SMTP_HOST'),
        port: this.configService.get<number>('SMTP_PORT', 587),
        secure:
          this.configService.get<string>('SMTP_SECURE', 'false') === 'true',
        auth: {
          user: this.configService.get<string>('SMTP_USER'),
          pass: this.configService.get<string>('SMTP_PASS'),
        },
      });
    } else if (emailService === 'gmail') {
      // Gmail configuration
      this.transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: this.configService.get<string>('GMAIL_USER'),
          pass: this.configService.get<string>('GMAIL_APP_PASSWORD'),
        },
      });
    } else {
      // Development mode - use ethereal email (fake SMTP)
      this.logger.warn(
        'No email service configured. Using development mode (emails will not be sent).',
      );
      void this.createTestAccount();
    }
  }

  /**
   * Create a test account for development (Ethereal Email)
   */
  private async createTestAccount(): Promise<void> {
    try {
      const testAccount = await nodemailer.createTestAccount();
      this.transporter = nodemailer.createTransport({
        host: 'smtp.ethereal.email',
        port: 587,
        secure: false,
        auth: {
          user: testAccount.user,
          pass: testAccount.pass,
        },
      });
      this.logger.log(`Development email account created: ${testAccount.user}`);
    } catch (error) {
      this.logger.error(
        `Failed to create test email account: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Verify email service connection
   * @returns true if connection is successful
   */
  async verifyConnection(): Promise<boolean> {
    try {
      await this.transporter.verify();
      this.logger.log('Email service connection verified');
      return true;
    } catch (error) {
      this.logger.error(
        `Email service connection failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  /**
   * Send a generic email (for system notifications, alerts, etc.)
   * @param to - Recipient email address
   * @param subject - Email subject
   * @param text - Plain text content
   * @param html - HTML content
   * @param attachments - Optional nodemailer attachments (inline images use a `cid`)
   * @returns `previewUrl`: where to read the message when it went to the
   *   development test account (Ethereal); absent for a real transport
   */
  async sendGenericEmail(
    to: string,
    subject: string,
    text: string,
    html: string,
    attachments?: nodemailer.SendMailOptions['attachments'],
  ): Promise<{ previewUrl?: string }> {
    try {
      const info: nodemailer.SentMessageInfo = await this.transporter.sendMail({
        from: `"${this.fromName}" <${this.fromEmail}>`,
        to,
        subject,
        text,
        html,
        ...(attachments && { attachments }),
      });

      this.logger.log(
        `Generic email sent to ${to}. Subject: "${subject}". Message ID: ${String(info.messageId)}`,
      );

      const previewUrl = nodemailer.getTestMessageUrl(info) || undefined;
      // Log preview URL for development
      if (previewUrl && process.env.NODE_ENV === 'development') {
        this.logger.log(`Preview URL: ${previewUrl}`);
      }
      return previewUrl ? { previewUrl } : {};
    } catch (error) {
      this.logger.error(
        `Failed to send generic email to ${to}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
