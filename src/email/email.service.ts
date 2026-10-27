import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import * as nodemailer from 'nodemailer';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as Handlebars from 'handlebars';

export interface EmailTemplateData {
  email: string;
  name?: string;
  inviteLink?: string;
  token?: string;
}

@Injectable()
export class EmailService {
  private transporter: nodemailer.Transporter;
  private fromEmail: string;
  private fromName: string;
  private frontendUrl: string;

  constructor(
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.fromEmail = this.configService.get<string>(
      'EMAIL_FROM',
      'noreply@curri.com',
    );
    this.fromName = this.configService.get<string>('EMAIL_FROM_NAME', 'Curri');
    this.frontendUrl = this.configService.get<string>(
      'FRONTEND_URL',
      'http://localhost:3000',
    );

    // Initialize transporter based on environment
    const emailService = this.configService.get<string>('EMAIL_SERVICE');

    if (emailService === 'smtp') {
      // SMTP configuration
      this.transporter = nodemailer.createTransport({
        host: this.configService.get<string>('SMTP_HOST'),
        port: this.configService.get<number>('SMTP_PORT', 587),
        secure: this.configService.get<boolean>('SMTP_SECURE', false),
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
   * Load and compile an email template
   * @param templateName - Name of the template file (without extension)
   * @param format - 'html' or 'txt'
   * @returns Compiled Handlebars template
   */
  private async loadTemplate(
    templateName: string,
    format: 'html' | 'txt',
  ): Promise<HandlebarsTemplateDelegate> {
    try {
      const templatePath = path.join(
        __dirname,
        'templates',
        `${templateName}.${format}`,
      );
      const templateContent = await fs.readFile(templatePath, 'utf-8');
      return Handlebars.compile(templateContent);
    } catch (error) {
      this.logger.error(
        `Failed to load template ${templateName}.${format}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  /**
   * Send confirmation email when user joins waitlist
   * @param email - Recipient email address
   * @param name - Optional recipient name
   */
  async sendConfirmationEmail(email: string, name?: string): Promise<void> {
    this.logger.debug(`Sending confirmation email to ${email}`);

    try {
      const data: EmailTemplateData = { email, name };

      // Load and compile templates
      const htmlTemplate = await this.loadTemplate(
        'confirmation-email',
        'html',
      );
      const textTemplate = await this.loadTemplate('confirmation-email', 'txt');

      const htmlContent = htmlTemplate(data);
      const textContent = textTemplate(data);

      // Send email
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const info: nodemailer.SentMessageInfo = await this.transporter.sendMail({
        from: `"${this.fromName}" <${this.fromEmail}>`,
        to: email,
        subject: "You're on the Curri waitlist!",
        text: textContent,
        html: htmlContent,
      });

      this.logger.log(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        `Confirmation email sent to ${email}. Message ID: ${String(info.messageId)}`,
      );

      // Log preview URL for development
      if (process.env.NODE_ENV === 'development') {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        const previewUrl = nodemailer.getTestMessageUrl(info);
        if (previewUrl) {
          this.logger.log(`Preview URL: ${String(previewUrl)}`);
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to send confirmation email to ${email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // Don't throw - we don't want email failures to break the waitlist submission
      // The entry is already created, email is a nice-to-have
    }
  }

  /**
   * Send invitation email with invite token
   * @param email - Recipient email address
   * @param token - Unique invite token
   * @param name - Optional recipient name
   */
  async sendInvitationEmail(
    email: string,
    token: string,
    name?: string,
  ): Promise<void> {
    this.logger.debug(`Sending invitation email to ${email}`);

    try {
      const inviteLink = `${this.frontendUrl}/invite/${token}`;
      const data: EmailTemplateData = { email, name, inviteLink, token };

      // Load and compile templates
      const htmlTemplate = await this.loadTemplate('invitation-email', 'html');
      const textTemplate = await this.loadTemplate('invitation-email', 'txt');

      const htmlContent = htmlTemplate(data);
      const textContent = textTemplate(data);

      // Send email
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const info: nodemailer.SentMessageInfo = await this.transporter.sendMail({
        from: `"${this.fromName}" <${this.fromEmail}>`,
        to: email,
        subject: 'Your Curri invite is ready! 🚀',
        text: textContent,
        html: htmlContent,
      });

      this.logger.log(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        `Invitation email sent to ${email}. Message ID: ${String(info.messageId)}`,
      );

      // Log preview URL for development
      if (process.env.NODE_ENV === 'development') {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        const previewUrl = nodemailer.getTestMessageUrl(info);
        if (previewUrl) {
          this.logger.log(`Preview URL: ${String(previewUrl)}`);
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to send invitation email to ${email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // Re-throw for invitation emails since they're critical
      throw error;
    }
  }

  /**
   * Send password setup email with Auth0 ticket URL
   * @param email - Recipient email address
   * @param passwordSetupLink - Auth0 password reset ticket URL
   * @param name - Optional recipient name
   */
  async sendPasswordSetupEmail(
    email: string,
    passwordSetupLink: string,
    name?: string,
  ): Promise<void> {
    this.logger.debug(`Sending password setup email to ${email}`);

    try {
      const data = { email, name, passwordSetupLink };

      // Load and compile templates
      const htmlTemplate = await this.loadTemplate(
        'password-setup-email',
        'html',
      );
      const textTemplate = await this.loadTemplate(
        'password-setup-email',
        'txt',
      );

      const htmlContent = htmlTemplate(data);
      const textContent = textTemplate(data);

      // Send email
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const info: nodemailer.SentMessageInfo = await this.transporter.sendMail({
        from: `"${this.fromName}" <${this.fromEmail}>`,
        to: email,
        subject: 'Set Your Password - Curri',
        text: textContent,
        html: htmlContent,
      });

      this.logger.log(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        `Password setup email sent to ${email}. Message ID: ${String(info.messageId)}`,
      );

      // Log preview URL for development
      if (process.env.NODE_ENV === 'development') {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        const previewUrl = nodemailer.getTestMessageUrl(info);
        if (previewUrl) {
          this.logger.log(`Preview URL: ${String(previewUrl)}`);
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to send password setup email to ${email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // Re-throw since this is critical
      throw error;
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
   * @returns `previewUrl`: where to read the message when it went to the
   *   development test account (Ethereal); absent for a real transport
   */
  async sendGenericEmail(
    to: string,
    subject: string,
    text: string,
    html: string,
  ): Promise<{ previewUrl?: string }> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const info: nodemailer.SentMessageInfo = await this.transporter.sendMail({
        from: `"${this.fromName}" <${this.fromEmail}>`,
        to,
        subject,
        text,
        html,
      });

      this.logger.log(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        `Generic email sent to ${to}. Subject: "${subject}". Message ID: ${String(info.messageId)}`,
      );

      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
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
