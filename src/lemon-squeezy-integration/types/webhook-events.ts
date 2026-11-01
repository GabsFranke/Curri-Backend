/**
 * Base interface for all Lemon Squeezy webhook events
 */
export interface LemonSqueezyWebhookEvent {
  meta: {
    event_name: string;
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: string;
    attributes: Record<string, unknown>;
    relationships?: Record<string, unknown>;
  };
}

/**
 * Order Created Event
 * Triggered when a one-time purchase is completed
 */
export interface OrderCreatedEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'order_created';
    custom_data: {
      auth0_user_id: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'orders';
    attributes: {
      store_id: number;
      customer_id: number;
      identifier: string;
      order_number: number;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      refunded: boolean;
      refunded_at: string | null;
      subtotal: number;
      discount_total: number;
      tax: number;
      total: number;
      subtotal_usd: number;
      discount_total_usd: number;
      tax_usd: number;
      total_usd: number;
      tax_name: string;
      tax_rate: string;
      currency: string;
      currency_rate: string;
      first_order_item: {
        id: number;
        order_id: number;
        product_id: number;
        variant_id: number;
        product_name: string;
        variant_name: string;
        price: number;
        quantity: number;
      };
      created_at: string;
      updated_at: string;
    };
  };
}

/**
 * Order Refunded Event
 * Triggered when an order is refunded
 */
export interface OrderRefundedEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'order_refunded';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'orders';
    attributes: {
      store_id: number;
      customer_id: number;
      identifier: string;
      order_number: number;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      refunded: boolean;
      refunded_at: string;
      subtotal: number;
      discount_total: number;
      tax: number;
      total: number;
      subtotal_usd: number;
      discount_total_usd: number;
      tax_usd: number;
      total_usd: number;
      currency: string;
      refunded_amount: number;
      first_order_item: {
        id: number;
        order_id: number;
        product_id: number;
        variant_id: number;
        product_name: string;
        variant_name: string;
        price: number;
        quantity: number;
      };
      created_at: string;
      updated_at: string;
    };
  };
}

/**
 * Subscription Created Event
 * Triggered when a new subscription is created
 */
export interface SubscriptionCreatedEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_created';
    custom_data: {
      auth0_user_id: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscriptions';
    attributes: {
      store_id: number;
      customer_id: number;
      order_id: number;
      order_item_id: number;
      product_id: number;
      variant_id: number;
      product_name: string;
      variant_name: string;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      card_brand: string;
      card_last_four: string;
      pause: null | {
        mode: string;
        resumes_at: string;
      };
      cancelled: boolean;
      trial_ends_at: string | null;
      billing_anchor: number;
      urls: {
        update_payment_method: string;
        customer_portal: string;
      };
      renews_at: string;
      ends_at: string | null;
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Updated Event
 * Triggered when a subscription is updated (plan change, status change, etc.)
 */
export interface SubscriptionUpdatedEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_updated';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscriptions';
    attributes: {
      store_id: number;
      customer_id: number;
      order_id: number;
      order_item_id: number;
      product_id: number;
      variant_id: number;
      product_name: string;
      variant_name: string;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      card_brand: string;
      card_last_four: string;
      pause: null | {
        mode: string;
        resumes_at: string;
      };
      cancelled: boolean;
      trial_ends_at: string | null;
      billing_anchor: number;
      urls: {
        update_payment_method: string;
        customer_portal: string;
      };
      renews_at: string;
      ends_at: string | null;
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Cancelled Event
 * Triggered when a subscription is cancelled
 */
export interface SubscriptionCancelledEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_cancelled';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscriptions';
    attributes: {
      store_id: number;
      customer_id: number;
      order_id: number;
      order_item_id: number;
      product_id: number;
      variant_id: number;
      product_name: string;
      variant_name: string;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      card_brand: string;
      card_last_four: string;
      pause: null;
      cancelled: boolean;
      trial_ends_at: string | null;
      billing_anchor: number;
      urls: {
        update_payment_method: string;
        customer_portal: string;
      };
      renews_at: string;
      ends_at: string;
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Resumed Event
 * Triggered when a cancelled subscription is resumed
 */
export interface SubscriptionResumedEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_resumed';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscriptions';
    attributes: {
      store_id: number;
      customer_id: number;
      order_id: number;
      order_item_id: number;
      product_id: number;
      variant_id: number;
      product_name: string;
      variant_name: string;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      card_brand: string;
      card_last_four: string;
      pause: null;
      cancelled: boolean;
      trial_ends_at: string | null;
      billing_anchor: number;
      urls: {
        update_payment_method: string;
        customer_portal: string;
      };
      renews_at: string;
      ends_at: string | null;
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Paused Event
 * Triggered when a subscription is paused
 */
export interface SubscriptionPausedEvent extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_paused';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscriptions';
    attributes: {
      store_id: number;
      customer_id: number;
      order_id: number;
      order_item_id: number;
      product_id: number;
      variant_id: number;
      product_name: string;
      variant_name: string;
      user_name: string;
      user_email: string;
      status: string;
      status_formatted: string;
      card_brand: string;
      card_last_four: string;
      pause: {
        mode: string;
        resumes_at: string;
      };
      cancelled: boolean;
      trial_ends_at: string | null;
      billing_anchor: number;
      urls: {
        update_payment_method: string;
        customer_portal: string;
      };
      renews_at: string;
      ends_at: string | null;
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Payment Success Event
 * Triggered when a subscription payment is successful
 */
export interface SubscriptionPaymentSuccessEvent
  extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_payment_success';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscription-invoices';
    attributes: {
      store_id: number;
      subscription_id: number;
      customer_id: number;
      user_name: string;
      user_email: string;
      billing_reason: string;
      card_brand: string;
      card_last_four: string;
      currency: string;
      currency_rate: string;
      status: string;
      status_formatted: string;
      refunded: boolean;
      refunded_at: string | null;
      subtotal: number;
      discount_total: number;
      tax: number;
      total: number;
      subtotal_usd: number;
      discount_total_usd: number;
      tax_usd: number;
      total_usd: number;
      subtotal_formatted: string;
      discount_total_formatted: string;
      tax_formatted: string;
      total_formatted: string;
      urls: {
        invoice_url: string;
      };
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Payment Refunded Event
 * Triggered when a subscription payment is refunded. `refunded_amount` is the
 * cumulative refund in cents, in the invoice currency (same as `total`).
 */
export interface SubscriptionPaymentRefundedEvent
  extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_payment_refunded';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscription-invoices';
    attributes: {
      store_id: number;
      subscription_id: number;
      customer_id: number;
      user_name: string;
      user_email: string;
      billing_reason: string;
      card_brand: string;
      card_last_four: string;
      currency: string;
      currency_rate: string;
      status: string;
      status_formatted: string;
      refunded: boolean;
      refunded_at: string | null;
      refunded_amount: number;
      subtotal: number;
      discount_total: number;
      tax: number;
      total: number;
      subtotal_usd: number;
      discount_total_usd: number;
      tax_usd: number;
      total_usd: number;
      subtotal_formatted: string;
      discount_total_formatted: string;
      tax_formatted: string;
      total_formatted: string;
      urls: {
        invoice_url: string;
      };
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Subscription Payment Failed Event
 * Triggered when a subscription payment fails
 */
export interface SubscriptionPaymentFailedEvent
  extends LemonSqueezyWebhookEvent {
  meta: {
    event_name: 'subscription_payment_failed';
    custom_data?: {
      auth0_user_id?: string;
      [key: string]: unknown;
    };
  };
  data: {
    id: string;
    type: 'subscription-invoices';
    attributes: {
      store_id: number;
      subscription_id: number;
      customer_id: number;
      user_name: string;
      user_email: string;
      billing_reason: string;
      card_brand: string;
      card_last_four: string;
      currency: string;
      currency_rate: string;
      status: string;
      status_formatted: string;
      refunded: boolean;
      refunded_at: string | null;
      subtotal: number;
      discount_total: number;
      tax: number;
      total: number;
      subtotal_usd: number;
      discount_total_usd: number;
      tax_usd: number;
      total_usd: number;
      subtotal_formatted: string;
      discount_total_formatted: string;
      tax_formatted: string;
      total_formatted: string;
      urls: {
        invoice_url: string;
      };
      created_at: string;
      updated_at: string;
      test_mode: boolean;
    };
  };
}

/**
 * Type guard to check if an event is an OrderCreatedEvent
 */
export function isOrderCreatedEvent(
  event: LemonSqueezyWebhookEvent,
): event is OrderCreatedEvent {
  return event.meta.event_name === 'order_created';
}

/**
 * Type guard to check if an event is an OrderRefundedEvent
 */
export function isOrderRefundedEvent(
  event: LemonSqueezyWebhookEvent,
): event is OrderRefundedEvent {
  return event.meta.event_name === 'order_refunded';
}

/**
 * Type guard to check if an event is a SubscriptionCreatedEvent
 */
export function isSubscriptionCreatedEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionCreatedEvent {
  return event.meta.event_name === 'subscription_created';
}

/**
 * Type guard to check if an event is a SubscriptionUpdatedEvent
 */
export function isSubscriptionUpdatedEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionUpdatedEvent {
  return event.meta.event_name === 'subscription_updated';
}

/**
 * Type guard to check if an event is a SubscriptionCancelledEvent
 */
export function isSubscriptionCancelledEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionCancelledEvent {
  return event.meta.event_name === 'subscription_cancelled';
}

/**
 * Type guard to check if an event is a SubscriptionResumedEvent
 */
export function isSubscriptionResumedEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionResumedEvent {
  return event.meta.event_name === 'subscription_resumed';
}

/**
 * Type guard to check if an event is a SubscriptionPausedEvent
 */
export function isSubscriptionPausedEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionPausedEvent {
  return event.meta.event_name === 'subscription_paused';
}

/**
 * Type guard to check if an event is a SubscriptionPaymentSuccessEvent
 */
export function isSubscriptionPaymentSuccessEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionPaymentSuccessEvent {
  return event.meta.event_name === 'subscription_payment_success';
}

/**
 * Type guard to check if an event is a SubscriptionPaymentFailedEvent
 */
export function isSubscriptionPaymentFailedEvent(
  event: LemonSqueezyWebhookEvent,
): event is SubscriptionPaymentFailedEvent {
  return event.meta.event_name === 'subscription_payment_failed';
}
