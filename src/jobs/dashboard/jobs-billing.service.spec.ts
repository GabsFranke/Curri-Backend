import { NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/library';
import {
  BillingService,
  InsufficientFundsException,
} from '../../billing/billing.service';
import { TokenUsage } from '../../billing/dto/token-usage.dto';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { JobsBillingService } from './jobs-billing.service';

const USER = 'auth0|user-1';

describe('JobsBillingService', () => {
  let billing: {
    calculateCostInCents: jest.Mock;
    checkSufficientBalance: jest.Mock;
    getBalance: jest.Mock;
    deductBalance: jest.Mock;
  };
  let llm: { getChatModel: jest.Mock };
  let balance: Decimal;
  let service: JobsBillingService;

  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;

  beforeEach(() => {
    balance = new Decimal(100);
    billing = {
      // quality: 1 cent / 1000 prompt + 1 cent / 100 completion; fast: a tenth of that.
      calculateCostInCents: jest.fn((usage: TokenUsage) => {
        const divisor = usage.model === 'fast-model' ? 10 : 1;
        return new Decimal(usage.promptTokens)
          .dividedBy(1000)
          .plus(new Decimal(usage.completionTokens).dividedBy(100))
          .dividedBy(divisor);
      }),
      checkSufficientBalance: jest.fn(async (_user: string, cents: number) =>
        balance.greaterThanOrEqualTo(cents),
      ),
      getBalance: jest.fn(async () => balance),
      deductBalance: jest.fn(async () => undefined),
    };
    llm = {
      getChatModel: jest.fn((group: string) => ({
        modelName: group === 'fast' ? 'fast-model' : 'quality-model',
      })),
    };
    service = new JobsBillingService(
      billing as unknown as BillingService,
      llm as unknown as LlmProxyService,
      logger,
    );
  });

  describe('estimates', () => {
    it('prices one quality-model extraction per uncached job plus one fast insight call', () => {
      const cents = service.estimateMatchCostCents(3, 5);

      expect(billing.calculateCostInCents).toHaveBeenCalledWith({
        model: 'quality-model',
        promptTokens: 1500,
        completionTokens: 155,
      });
      expect(billing.calculateCostInCents).toHaveBeenCalledWith({
        model: 'fast-model',
        promptTokens: 370 + 90 * 5,
        completionTokens: 55 * 5,
      });
      // extraction: 3 x (1500/1000 + 155/100) = 9.15; insight: (820/1000 + 275/100) / 10 = 0.357
      expect(cents).toBe(9.507);
    });

    it('is 0 for no jobs', () => {
      expect(service.estimateMatchCostCents(0, 0)).toBe(0);
      expect(billing.calculateCostInCents).not.toHaveBeenCalled();
    });

    it('prices a suggestion call on the fast model', () => {
      // (800/1000 + 150/100) / 10
      expect(service.estimateSuggestCostCents()).toBe(0.23);
    });
  });

  describe('assertSufficientBalance', () => {
    it('passes when the balance covers the amount', async () => {
      await expect(
        service.assertSufficientBalance(USER, 100),
      ).resolves.toBeUndefined();
    });

    it('throws a 402 with required, available and shortfall cents', async () => {
      balance = new Decimal(2);

      const error: unknown = await service
        .assertSufficientBalance(USER, 5.5)
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(InsufficientFundsException);
      expect((error as InsufficientFundsException).getStatus()).toBe(402);
      expect((error as InsufficientFundsException).getResponse()).toMatchObject(
        {
          details: {
            requiredCents: 5.5,
            availableCents: 2,
            shortfallCents: 3.5,
          },
        },
      );
    });
  });

  describe('chargeUsage', () => {
    const usages: TokenUsage[] = [
      { model: 'quality-model', promptTokens: 2000, completionTokens: 100 },
      { model: 'quality-model', promptTokens: 1000, completionTokens: 100 },
      { model: 'fast-model', promptTokens: 500, completionTokens: 50 },
    ];

    it('deducts the summed cost of every usage entry in one call', async () => {
      const summary = await service.chargeUsage(
        USER,
        usages,
        'Jobs For You: job matching',
        { jobsMatched: 2, cachedJobs: 1 },
      );

      // quality: (2 + 1) + (1 + 1) = 5; fast: (0.5 + 0.5) / 10 = 0.1
      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      const [user, amount, metadata] = billing.deductBalance.mock.calls[0];
      expect(user).toBe(USER);
      expect(new Decimal(amount).toNumber()).toBe(5.1);
      expect(metadata).toEqual({
        description: 'Jobs For You: job matching',
        modelName: 'quality-model,fast-model',
        promptTokens: 3500,
        completionTokens: 250,
        extra: {
          jobsMatched: 2,
          cachedJobs: 1,
          model: 'quality-model,fast-model',
          usageByModel: {
            'quality-model': {
              promptTokens: 3000,
              completionTokens: 200,
              costCents: 5,
            },
            'fast-model': {
              promptTokens: 500,
              completionTokens: 50,
              costCents: 0.1,
            },
          },
        },
      });
      expect(summary).toEqual({
        free: false,
        costCents: 5.1,
        promptTokens: 3500,
        completionTokens: 250,
      });
    });

    it('deducts nothing when no tokens were consumed', async () => {
      const summary = await service.chargeUsage(USER, [], 'nothing');

      expect(billing.deductBalance).not.toHaveBeenCalled();
      expect(summary).toEqual({
        free: false,
        costCents: 0,
        promptTokens: 0,
        completionTokens: 0,
      });
    });

    it('deducts the remaining balance when the actual cost exceeds it', async () => {
      balance = new Decimal(4);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 4),
      );

      const summary = await service.chargeUsage(USER, usages, 'matching');

      expect(billing.deductBalance).toHaveBeenCalledTimes(2);
      const [, amount, metadata] = billing.deductBalance.mock.calls[1];
      expect(new Decimal(amount).toNumber()).toBe(4);
      expect(metadata.extra).toMatchObject({ actualCostCents: 5.1 });
      expect(summary.costCents).toBe(4);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('never deducts more than the actual cost when the retry finds a larger balance', async () => {
      // The first deduction failed (for example a concurrent top-up raced
      // it), and by the time the balance is read again it exceeds the cost.
      balance = new Decimal(50);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 4),
      );

      const summary = await service.chargeUsage(USER, usages, 'matching');

      expect(billing.deductBalance).toHaveBeenCalledTimes(2);
      const [, amount] = billing.deductBalance.mock.calls[1];
      expect(new Decimal(amount).toNumber()).toBe(5.1);
      expect(summary.costCents).toBe(5.1);
    });

    it('charges nothing more when the balance is already empty', async () => {
      balance = new Decimal(0);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 0),
      );

      const summary = await service.chargeUsage(USER, usages, 'matching');

      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      expect(summary.costCents).toBe(0);
    });

    it('propagates billing errors other than insufficient funds', async () => {
      billing.deductBalance.mockRejectedValueOnce(
        new NotFoundException('no user'),
      );

      await expect(
        service.chargeUsage(USER, usages, 'matching'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
