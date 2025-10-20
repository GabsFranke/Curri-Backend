import { registerAs } from '@nestjs/config';

export interface FundingOption {
  amountCents: number;
  label: string;
  priceIdKey: 'usd3' | 'usd6' | 'usd10' | 'usd25';
}

export interface BillingConfiguration {
  markupPercentage: number;
  lowBalanceThresholdCents: number;
  minimumBalanceCents: number;
  fundingOptions: FundingOption[];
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
    // Funding options - easily configurable
    fundingOptions: [
      { amountCents: 300, label: '$3', priceIdKey: 'usd3' },
      { amountCents: 600, label: '$6', priceIdKey: 'usd6' },
      { amountCents: 1000, label: '$10', priceIdKey: 'usd10' },
      { amountCents: 2500, label: '$25', priceIdKey: 'usd25' },
    ],
  }),
);
