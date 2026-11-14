/**
 * Idempotency Helper
 * Generates deterministic idempotency keys for webhook operations
 */
export class IdempotencyHelper {
  /**
   * Generate deterministic idempotency key for webhook operations
   */
  static generateKey(parts: {
    eventType: string;
    resourceId: string;
    operation: string;
    timestamp?: string;
  }): string {
    const { eventType, resourceId, operation, timestamp } = parts;
    const components = [eventType, resourceId, operation];
    if (timestamp) {
      components.push(timestamp);
    }
    return components.join(':');
  }

  /**
   * Generate key for order operations
   * @param orderId Lemon Squeezy order ID
   * @param operation Type of operation (credit or refund)
   * @returns Idempotency key in format: order:{orderId}:{operation}
   */
  static forOrder(orderId: string, operation: 'credit' | 'refund'): string {
    return this.generateKey({
      eventType: 'order',
      resourceId: orderId,
      operation,
    });
  }

  /**
   * Generate key for subscription operations
   * @param subscriptionId Lemon Squeezy subscription ID
   * @param operation Type of operation
   * @param periodStart Optional period start date for recurring operations
   * @returns Idempotency key in format: subscription:{subscriptionId}:{operation}[:{timestamp}]
   */
  static forSubscription(
    subscriptionId: string,
    operation: 'initial' | 'monthly' | 'clear',
    periodStart?: Date,
  ): string {
    return this.generateKey({
      eventType: 'subscription',
      resourceId: subscriptionId,
      operation,
      timestamp: periodStart?.toISOString(),
    });
  }
}
