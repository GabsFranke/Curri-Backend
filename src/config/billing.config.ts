import { registerAs } from '@nestjs/config';

export interface BillingConfiguration {
  markupPercentage: number;
  lowBalanceThresholdCents: number;
  minimumBalanceCents: number;
}

export default registerAs(
  'billing',
  (): BillingConfiguration => ({
    markupPercentage: parseInt(
      process.env.BILLING_MARKUP_PERCENTAGE || '20',
      10,
    ),
    lowBalanceThresholdCents: parseInt(
      process.env.LOW_BALANCE_THRESHOLD_CENTS || '300',
      10,
    ), // Default $3.00
    minimumBalanceCents: 0, // Allow balance to go to zero
  }),
);
