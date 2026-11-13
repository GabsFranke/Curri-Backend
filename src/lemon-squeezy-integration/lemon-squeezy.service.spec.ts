import type { ConfigService } from '@nestjs/config';
import { updateSubscription } from '@lemonsqueezy/lemonsqueezy.js';
import { LemonSqueezyService } from './lemon-squeezy.service';

jest.mock('@lemonsqueezy/lemonsqueezy.js', () => ({
  lemonSqueezySetup: jest.fn(),
  createCheckout: jest.fn(),
  getSubscription: jest.fn(),
  updateSubscription: jest.fn(),
  cancelSubscription: jest.fn(),
}));

describe('LemonSqueezyService updateSubscriptionPlan', () => {
  const updateMock = updateSubscription as jest.Mock;
  let service: LemonSqueezyService;

  beforeEach(() => {
    updateMock.mockReset();
    updateMock.mockResolvedValue({
      data: { data: { id: '1', attributes: { variant_id: 2372445 } } },
    });
    service = new LemonSqueezyService({
      get: () => ({ apiKey: 'key', storeId: '1' }),
    } as unknown as ConfigService);
  });

  it('invoices the prorated difference immediately and resumes a cancelled subscription', async () => {
    await service.updateSubscriptionPlan('1', '2372445');

    expect(updateMock).toHaveBeenCalledWith('1', {
      variantId: 2372445,
      cancelled: false,
      invoiceImmediately: true,
    });
  });
});
