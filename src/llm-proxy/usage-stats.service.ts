import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';

export interface UsageStats {
  // Time period stats
  periodStart: Date;
  periodEnd: Date;
  durationMinutes: number;

  // Request stats
  totalRequests: number;
  requestsPerMinute: number;

  // Token stats
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  tokensPerMinute: number;
  avgInputTokensPerRequest: number;
  avgOutputTokensPerRequest: number;

  // User stats
  totalUsers: number;
  activeUsers: number; // Users who made requests in this period
}

export interface QuotaUsageReport {
  // Current stats (last hour)
  steadyState: UsageStats;

  // Peak stats (last 24 hours)
  peakState: UsageStats;

  // User counts
  totalRegisteredUsers: number;
  activeUsersLast24h: number;
  activeUsersLast7d: number;

  // Provider info
  provider: string;
  timestamp: Date;
}

@Injectable()
export class UsageStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Calculate usage stats for a given time period
   */
  private async calculateUsageStats(
    startTime: Date,
    endTime: Date,
  ): Promise<UsageStats> {
    const durationMs = endTime.getTime() - startTime.getTime();
    const durationMinutes = durationMs / (1000 * 60);

    // Get chat history with token usage in this period
    const chatHistory = await this.prisma.chatHistory.findMany({
      where: {
        timestamp: {
          gte: startTime,
          lte: endTime,
        },
        role: 'AGENT', // Only count agent responses (which have token usage)
        credits_used: {
          not: null, // Only messages with credits (i.e., LLM calls)
        },
      },
      select: {
        auth0_user_id: true,
        metadata: true,
        credits_used: true,
      },
    });

    // Extract token usage from metadata
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    const uniqueUsers = new Set<string>();

    for (const message of chatHistory) {
      uniqueUsers.add(message.auth0_user_id);

      // Extract token usage from metadata
      // Tokens can be in metadata.usage or directly in metadata
      const metadata = message.metadata as {
        usage?: {
          promptTokens?: number;
          completionTokens?: number;
          input_tokens?: number;
          output_tokens?: number;
        };
        promptTokens?: number;
        completionTokens?: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
        input_tokens?: number;
        output_tokens?: number;
      } | null;

      if (metadata?.usage) {
        // Check nested usage object first
        totalInputTokens +=
          metadata.usage.promptTokens || metadata.usage.input_tokens || 0;
        totalOutputTokens +=
          metadata.usage.completionTokens || metadata.usage.output_tokens || 0;
      } else if (metadata) {
        // Check direct metadata fields (agent responses keep prompt-cache
        // tokens apart from promptTokens)
        totalInputTokens +=
          (metadata.promptTokens || metadata.input_tokens || 0) +
          (metadata.cacheReadTokens || 0) +
          (metadata.cacheWriteTokens || 0);
        totalOutputTokens +=
          metadata.completionTokens || metadata.output_tokens || 0;
      }
    }

    const totalRequests = chatHistory.length;
    const totalTokens = totalInputTokens + totalOutputTokens;

    return {
      periodStart: startTime,
      periodEnd: endTime,
      durationMinutes,
      totalRequests,
      requestsPerMinute: totalRequests / durationMinutes,
      totalInputTokens,
      totalOutputTokens,
      totalTokens,
      tokensPerMinute: totalTokens / durationMinutes,
      avgInputTokensPerRequest:
        totalRequests > 0 ? totalInputTokens / totalRequests : 0,
      avgOutputTokensPerRequest:
        totalRequests > 0 ? totalOutputTokens / totalRequests : 0,
      totalUsers: uniqueUsers.size,
      activeUsers: uniqueUsers.size,
    };
  }

  /**
   * Find peak usage period in the last 24 hours
   * Divides 24 hours into 1-hour windows and finds the highest usage
   */
  private async findPeakUsage(
    endTime: Date,
    windowMinutes = 60,
  ): Promise<UsageStats> {
    const last24Hours = new Date(endTime.getTime() - 24 * 60 * 60 * 1000);
    const windows: UsageStats[] = [];

    // Check each hour window
    for (let i = 0; i < 24; i++) {
      const windowStart = new Date(last24Hours.getTime() + i * 60 * 60 * 1000);
      const windowEnd = new Date(
        windowStart.getTime() + windowMinutes * 60 * 1000,
      );

      if (windowEnd > endTime) break;

      const stats = await this.calculateUsageStats(windowStart, windowEnd);
      windows.push(stats);
    }

    // Find window with highest TPM
    if (windows.length === 0) {
      return this.calculateUsageStats(last24Hours, endTime);
    }

    return windows.reduce((peak, current) =>
      current.tokensPerMinute > peak.tokensPerMinute ? current : peak,
    );
  }

  /**
   * Generate comprehensive quota usage report
   */
  async generateQuotaUsageReport(provider: string): Promise<QuotaUsageReport> {
    const now = new Date();

    // Steady state: last hour
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const steadyState = await this.calculateUsageStats(oneHourAgo, now);

    // Peak state: highest usage hour in last 24 hours
    const peakState = await this.findPeakUsage(now);

    // Total registered users
    const totalRegisteredUsers = await this.prisma.appUser.count();

    // Active users in last 24 hours
    const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const activeUsersLast24h = await this.prisma.chatHistory.findMany({
      where: {
        timestamp: {
          gte: last24h,
        },
        role: 'AGENT',
        credits_used: {
          not: null,
        },
      },
      select: {
        auth0_user_id: true,
      },
      distinct: ['auth0_user_id'],
    });

    // Active users in last 7 days
    const last7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const activeUsersLast7d = await this.prisma.chatHistory.findMany({
      where: {
        timestamp: {
          gte: last7d,
        },
        role: 'AGENT',
        credits_used: {
          not: null,
        },
      },
      select: {
        auth0_user_id: true,
      },
      distinct: ['auth0_user_id'],
    });

    this.logger.log(
      `Generated quota usage report for ${provider}: ` +
        `Steady TPM: ${steadyState.tokensPerMinute.toFixed(0)}, ` +
        `Peak TPM: ${peakState.tokensPerMinute.toFixed(0)}, ` +
        `Active users (24h): ${activeUsersLast24h.length}`,
    );

    return {
      steadyState,
      peakState,
      totalRegisteredUsers,
      activeUsersLast24h: activeUsersLast24h.length,
      activeUsersLast7d: activeUsersLast7d.length,
      provider,
      timestamp: now,
    };
  }

  /**
   * Format usage stats for display
   */
  formatUsageStats(stats: UsageStats): string {
    return `
Period: ${stats.periodStart.toISOString()} to ${stats.periodEnd.toISOString()}
Duration: ${stats.durationMinutes.toFixed(0)} minutes
Requests: ${stats.totalRequests} (${stats.requestsPerMinute.toFixed(2)} RPM)
Tokens: ${stats.totalTokens.toLocaleString()} (${stats.tokensPerMinute.toFixed(0)} TPM)
  - Input: ${stats.totalInputTokens.toLocaleString()} (avg ${stats.avgInputTokensPerRequest.toFixed(0)}/request)
  - Output: ${stats.totalOutputTokens.toLocaleString()} (avg ${stats.avgOutputTokensPerRequest.toFixed(0)}/request)
Active Users: ${stats.activeUsers}
    `.trim();
  }
}
