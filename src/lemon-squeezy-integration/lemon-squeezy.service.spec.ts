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
    updateMock.mockResolvedValue({ data: { data: { id: '1' } } });
    service = new LemonSqueezyService({
      get: () => ({ apiKey: 'key', storeId: '1' }),
    } as unknown as ConfigService);
  });

  it('invoices the prorated difference immediately on an upgrade', async () => {
    await service.updateSubscriptionPlan('1', '2372445', true);

    expect(updateMock).toHaveBeenCalledWith('1', {
      variantId: 2372445,
      invoiceImmediately: true,
    });
  });

  it('disables prorations when nothing is charged now', async () => {
    await service.updateSubscriptionPlan('1', '1347043', false);

    expect(updateMock).toHaveBeenCalledWith('1', {
      variantId: 1347043,
      disableProrations: true,
    });
  });
});
