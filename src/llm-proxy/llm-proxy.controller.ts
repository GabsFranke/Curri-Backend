import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NotificationService } from './notification.service';

@Controller('api/v1/llm-proxy')
@UseGuards(JwtAuthGuard)
export class LlmProxyController {
  constructor(private readonly notificationService: NotificationService) {}

  /**
   * Get recent quota notifications (admin only in production)
   * TODO: Add admin role guard
   */
  @Get('quota-notifications')
  getQuotaNotifications() {
    return {
      notifications: this.notificationService.getRecentNotifications(20),
      stats: this.notificationService.getQuotaErrorStats(),
    };
  }
}
