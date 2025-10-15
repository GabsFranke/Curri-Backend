/**
 * Paddle Webhook Event Types
 * These interfaces define the structure of webhook events received from Paddle
 */

export interface PaddleWebhookEvent {
  eventId: string;
  eventType: string;
  occurredAt: string;
  data: unknown;
}

export interface PaddleTransactionCompletedData {
  id: string;
  status: string;
  customerId: string;
  items: Array<{
    priceId: string;
    price: {
      id: string;
      description: string;
      unitPrice: {
        amount: string;
        currencyCode: string;
      };
    };
    quantity: number;
  }>;
  details: {
    totals: {
      total: string;
      subtotal: string;
      tax: string;
      credit: string;
      balance: string;
      discount: string;
      currencyCode: string;
    };
  };
  customData?: {
    auth0_user_id?: string;
  };
}

export interface PaddleTransactionRefundedData {
  id: string;
  status: string;
  customerId: string;
  items: Array<{
    price: {
      id: string;
    };
    quantity: number;
  }>;
  details: {
    totals: {
      total: string;
      refund: string;
      currencyCode: string;
    };
  };
  customData?: {
    auth0_user_id?: string;
  };
}

export interface PaddleSubscriptionData {
  id: string;
  status: string;
  customerId: string;
  items: Array<{
    price: {
      id: string;
      description?: string;
      billingCycle?: {
        interval: string;
        frequency: number;
      };
    };
    quantity: number;
  }>;
  currentBillingPeriod: {
    startsAt: string;
    endsAt: string;
  };
  scheduledChange?: {
    action: string;
    effectiveAt: string;
  };
  customData?: {
    auth0_user_id?: string;
  };
}
