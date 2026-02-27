import { normalizeTierName } from './lemon-squeezy.config';
import { SubscriptionTier } from '@prisma/client';

describe('normalizeTierName', () => {
  it('should normalize lowercase tier names to uppercase', () => {
    expect(normalizeTierName('basic')).toBe(SubscriptionTier.BASIC);
    expect(normalizeTierName('standard')).toBe(SubscriptionTier.STANDARD);
    expect(normalizeTierName('premium')).toBe(SubscriptionTier.PREMIUM);
    expect(normalizeTierName('pro')).toBe(SubscriptionTier.PRO);
    expect(normalizeTierName('free')).toBe(SubscriptionTier.FREE);
  });

  it('should handle mixed case tier names', () => {
    expect(normalizeTierName('Basic')).toBe(SubscriptionTier.BASIC);
    expect(normalizeTierName('StAnDaRd')).toBe(SubscriptionTier.STANDARD);
    expect(normalizeTierName('PREMIUM')).toBe(SubscriptionTier.PREMIUM);
  });

  it('should accept already uppercase tier names', () => {
    expect(normalizeTierName('BASIC')).toBe(SubscriptionTier.BASIC);
    expect(normalizeTierName('STANDARD')).toBe(SubscriptionTier.STANDARD);
    expect(normalizeTierName('PREMIUM')).toBe(SubscriptionTier.PREMIUM);
    expect(normalizeTierName('PRO')).toBe(SubscriptionTier.PRO);
    expect(normalizeTierName('FREE')).toBe(SubscriptionTier.FREE);
  });

  it('should throw error for invalid tier names', () => {
    expect(() => normalizeTierName('invalid')).toThrow(
      'Invalid subscription tier: invalid',
    );
    expect(() => normalizeTierName('enterprise')).toThrow(
      'Invalid subscription tier: enterprise',
    );
    expect(() => normalizeTierName('')).toThrow('Invalid subscription tier: ');
  });
});
