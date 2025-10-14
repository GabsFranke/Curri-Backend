export interface FundingOptionDto {
  amountCents: number;
  label: string;
  priceId: string;
}

export interface BillingConfigDto {
  fundingOptions: FundingOptionDto[];
  lowBalanceThresholdCents: number;
}
