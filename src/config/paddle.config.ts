import { registerAs } from '@nestjs/config';

export interface PaddleConfiguration {
  apiKey?: string;
  webhookSecret?: string;
  environment: string;
  priceIds: {
    usd3?: string;
    usd6?: string;
    usd10?: string;
    usd25?: string;
  };
  subscriptionPriceIds: {
    basic?: string;
    standard?: string;
    premium?: string;
    pro?: string;
  };
}

export default registerAs(
  'paddle',
  (): PaddleConfiguration => ({
    apiKey: process.env.PADDLE_API_KEY,
    webhookSecret: process.env.PADDLE_WEBHOOK_SECRET,
    environment: process.env.PADDLE_ENVIRONMENT || 'sandbox',
    priceIds: {
      usd3: process.env.PADDLE_PRICE_ID_3USD,
      usd6: process.env.PADDLE_PRICE_ID_6USD,
      usd10: process.env.PADDLE_PRICE_ID_10USD,
      usd25: process.env.PADDLE_PRICE_ID_25USD,
    },
    subscriptionPriceIds: {
      basic: process.env.PADDLE_SUBSCRIPTION_PRICE_ID_BASIC,
      standard: process.env.PADDLE_SUBSCRIPTION_PRICE_ID_STANDARD,
      premium: process.env.PADDLE_SUBSCRIPTION_PRICE_ID_PREMIUM,
      pro: process.env.PADDLE_SUBSCRIPTION_PRICE_ID_PRO,
    },
  }),
);
