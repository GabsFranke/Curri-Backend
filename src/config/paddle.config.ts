import { registerAs } from '@nestjs/config';

export default registerAs('paddle', () => ({
  apiKey: process.env.PADDLE_API_KEY,
  webhookSecret: process.env.PADDLE_WEBHOOK_SECRET,
  environment: process.env.PADDLE_ENVIRONMENT || 'sandbox',
  priceIds: {
    usd3: process.env.PADDLE_PRICE_ID_3USD,
    usd6: process.env.PADDLE_PRICE_ID_6USD,
    usd10: process.env.PADDLE_PRICE_ID_10USD,
    usd25: process.env.PADDLE_PRICE_ID_25USD,
  },
}));
