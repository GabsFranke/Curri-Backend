import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import { EmailService } from '../email/email.service';
import { QuotaError } from './quota-detection.util';
import { UsageStatsService, QuotaUsageReport } from './usage-stats.service';
import * as Handlebars from 'handlebars';
import * as fs from 'fs/promises';
import * as path from 'path';

export interface QuotaNotification {
  timestamp: Date;
  provider: string;
  errorType: string;
  message: string;
  fallbackProvider?: string;
  userId?: string;
  taskId?: string;
}

@Injectable()
export class NotificationService {
  private quotaNotifications: QuotaNotification[] = [];
  private readonly MAX_NOTIFICATIONS = 100; // Keep last 100 notifications
  private adminEmail: string;
  private frontendUrl: string;

  constructor(
    private readonly logger: LoggerService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly usageStatsService: UsageStatsService,
  ) {
    this.adminEmail = this.configService.get<string>(
      'ADMIN_EMAIL',
      'admin@curri.com',
    );
    this.frontendUrl = this.configService.get<string>(
      'FRONTEND_URL',
      'http://localhost:3000',
    );
  }

  /**
   * Log and store a quota error notification
   */
  notifyQuotaError(
    quotaError: QuotaError,
    fallbackProvider?: string,
    context?: { userId?: string; taskId?: string },
  ): void {
    const notification: QuotaNotification = {
      timestamp: new Date(),
      provider: quotaError.provider,
      errorType: quotaError.errorType,
      message: quotaError.message,
      fallbackProvider,
      userId: context?.userId,
      taskId: context?.taskId,
    };

    // Store notification
    this.quotaNotifications.push(notification);
    if (this.quotaNotifications.length > this.MAX_NOTIFICATIONS) {
      this.quotaNotifications.shift(); // Remove oldest
    }

    // Log with appropriate level
    const logMessage = this.formatLogMessage(notification);

    if (fallbackProvider) {
      this.logger.warn(logMessage);
    } else {
      this.logger.error(logMessage);
    }

    // TODO: Implement additional notification channels
    // - Email to admins
    // - Slack webhook
    // - PagerDuty alert
    // - User notification (if applicable)
    void this.sendAdminAlert(notification);
  }

  /**
   * Format log message for quota errors
   */
  private formatLogMessage(notification: QuotaNotification): string {
    const parts = [
      `[QUOTA ERROR] ${notification.message}`,
      `Provider: ${notification.provider}`,
      `Type: ${notification.errorType}`,
    ];

    if (notification.fallbackProvider) {
      parts.push(`Fallback: ${notification.fallbackProvider}`);
    }

    if (notification.userId) {
      parts.push(`User: ${notification.userId}`);
    }

    if (notification.taskId) {
      parts.push(`Task: ${notification.taskId}`);
    }

    return parts.join(' | ');
  }

  /**
   * Send alert to administrators
   */
  private async sendAdminAlert(notification: QuotaNotification): Promise<void> {
    try {
      // Generate usage stats report
      let usageReport: QuotaUsageReport | null = null;
      try {
        usageReport = await this.usageStatsService.generateQuotaUsageReport(
          notification.provider,
        );
      } catch (error) {
        this.logger.error(
          `Failed to generate usage stats: ${error instanceof Error ? error.message : String(error)}`,
        );
        // Continue without stats - don't let this break the email
      }

      // Prepare template data
      const templateData = {
        timestamp: notification.timestamp.toISOString(),
        provider: notification.provider,
        errorType: notification.errorType,
        message: notification.message,
        fallbackProvider: notification.fallbackProvider,
        hasFallback: !!notification.fallbackProvider,
        isThrottling: notification.errorType === 'throttling',
        isRateLimit: notification.errorType === 'rate_limit',
        userId: notification.userId,
        taskId: notification.taskId,
        dashboardUrl: `${this.frontendUrl}/api/v1/llm-proxy/quota-notifications`,
        retryAfter: undefined, // TODO: Add retryAfter to QuotaNotification if needed

        // Usage stats
        hasUsageStats: !!usageReport,
        usageStats: usageReport
          ? {
              // Steady state (last hour)
              steadyStateTPM: Math.round(
                usageReport.steadyState.tokensPerMinute,
              ),
              steadyStateRPM:
                usageReport.steadyState.requestsPerMinute.toFixed(2),
              steadyStateAvgInput: Math.round(
                usageReport.steadyState.avgInputTokensPerRequest,
              ),
              steadyStateAvgOutput: Math.round(
                usageReport.steadyState.avgOutputTokensPerRequest,
              ),

              // Peak state (last 24h)
              peakStateTPM: Math.round(usageReport.peakState.tokensPerMinute),
              peakStateRPM: usageReport.peakState.requestsPerMinute.toFixed(2),
              peakStateAvgInput: Math.round(
                usageReport.peakState.avgInputTokensPerRequest,
              ),
              peakStateAvgOutput: Math.round(
                usageReport.peakState.avgOutputTokensPerRequest,
              ),
              peakStatePeriod: `${usageReport.peakState.periodStart.toLocaleTimeString()} - ${usageReport.peakState.periodEnd.toLocaleTimeString()}`,

              // User stats
              totalUsers: usageReport.totalRegisteredUsers.toLocaleString(),
              activeUsers24h: usageReport.activeUsersLast24h.toLocaleString(),
              activeUsers7d: usageReport.activeUsersLast7d.toLocaleString(),
            }
          : null,
      };

      // Load and compile templates
      const htmlTemplate = await this.loadTemplate('quota-alert-email', 'html');
      const textTemplate = await this.loadTemplate('quota-alert-email', 'txt');

      const htmlContent = htmlTemplate(templateData);
      const textContent = textTemplate(templateData);

      // Determine subject based on severity
      const subject = notification.fallbackProvider
        ? `⚠️ LLM Quota Alert: ${notification.provider} (Fallback Active)`
        : `🚨 CRITICAL: LLM Quota Alert: ${notification.provider} (No Fallback)`;

      // Send email using the email service's transporter
      await this.sendEmail(this.adminEmail, subject, textContent, htmlContent);

      this.logger.log(
        `Quota alert email sent to ${this.adminEmail} for ${notification.provider}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send quota alert email: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Don't throw - we don't want email failures to break the notification system
    }
  }

  /**
   * Load and compile an email template
   */
  private async loadTemplate(
    templateName: string,
    format: 'html' | 'txt',
  ): Promise<HandlebarsTemplateDelegate> {
    try {
      const templatePath = path.join(
        __dirname,
        '..',
        'email',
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
   * Send email using the email service
   */
  private async sendEmail(
    to: string,
    subject: string,
    text: string,
    html: string,
  ): Promise<void> {
    await this.emailService.sendGenericEmail(to, subject, text, html);
  }

  /**
   * Get recent quota notifications
   */
  getRecentNotifications(limit = 10): QuotaNotification[] {
    return this.quotaNotifications.slice(-limit).reverse();
  }

  /**
   * Get quota error count by provider
   */
  getQuotaErrorStats(): Record<string, number> {
    const stats: Record<string, number> = {};

    for (const notification of this.quotaNotifications) {
      stats[notification.provider] = (stats[notification.provider] || 0) + 1;
    }

    return stats;
  }

  /**
   * Clear old notifications (for maintenance)
   */
  clearOldNotifications(olderThanHours = 24): void {
    const cutoffTime = new Date();
    cutoffTime.setHours(cutoffTime.getHours() - olderThanHours);

    this.quotaNotifications = this.quotaNotifications.filter(
      (n) => n.timestamp > cutoffTime,
    );

    this.logger.log(
      `Cleared quota notifications older than ${olderThanHours} hours`,
    );
  }
}
