export interface FundingOptionDto {
  amountCents: number;
  label: string;
  variantId: string;
}

export interface BillingConfigDto {
  fundingOptions: FundingOptionDto[];
  lowBalanceThresholdCents: number;
}
