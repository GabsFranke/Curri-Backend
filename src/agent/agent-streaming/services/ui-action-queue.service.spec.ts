import { Test, TestingModule } from '@nestjs/testing';
import { ReplaySubject } from 'rxjs';
import { UiActionQueueService } from './ui-action-queue.service';
import { LoggerService } from 'src/logger/logger.service';
import { UiActionDto } from '../../dto/ui-action.dto';

describe('UiActionQueueService', () => {
  let service: UiActionQueueService;
  let mockLogger: jest.Mocked<LoggerService>;

  beforeEach(async () => {
    mockLogger = {
      setPath: jest.fn(),
      debug: jest.fn(),
    } as unknown as jest.Mocked<LoggerService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UiActionQueueService,
        { provide: LoggerService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<UiActionQueueService>(UiActionQueueService);
  });

  afterEach(() => {
    jest.clearAllTimers();
  });

  describe('queueAction', () => {
    it('should deduplicate TEMPLATE_UPDATED actions with same templateId', (done) => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue 3 TEMPLATE_UPDATED actions for same template
      const action1: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };
      const action2: UiActionDto = {
        id: '2',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };
      const action3: UiActionDto = {
        id: '3',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);
      service.queueAction(sessionId, action3, subscriber);

      // Wait for debounce to flush
      setTimeout(() => {
        // Should only emit the last action (action3)
        expect(emittedActions).toHaveLength(1);
        expect(emittedActions[0]).toMatchObject({
          event: 'ui_action',
          data: expect.objectContaining({
            id: '3',
            type: 'TEMPLATE_UPDATED',
          }),
        });
        done();
      }, 150);
    });

    it('should NOT deduplicate PROFILE_ITEMS_STAGED actions', (done) => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue 3 PROFILE_ITEMS_STAGED actions (should all be emitted)
      const action1: UiActionDto = {
        id: '1',
        type: 'PROFILE_ITEMS_STAGED',
        payload: { section: 'experience', created: [{ id: 'item1' }] },
      };
      const action2: UiActionDto = {
        id: '2',
        type: 'PROFILE_ITEMS_STAGED',
        payload: { section: 'experience', created: [{ id: 'item2' }] },
      };
      const action3: UiActionDto = {
        id: '3',
        type: 'PROFILE_ITEMS_STAGED',
        payload: { section: 'experience', created: [{ id: 'item3' }] },
      };

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);
      service.queueAction(sessionId, action3, subscriber);

      // Wait for debounce to flush
      setTimeout(() => {
        // Should emit all 3 actions
        expect(emittedActions).toHaveLength(3);
        expect(emittedActions[0]).toMatchObject({
          event: 'ui_action',
          data: expect.objectContaining({ id: '1' }),
        });
        expect(emittedActions[1]).toMatchObject({
          event: 'ui_action',
          data: expect.objectContaining({ id: '2' }),
        });
        expect(emittedActions[2]).toMatchObject({
          event: 'ui_action',
          data: expect.objectContaining({ id: '3' }),
        });
        done();
      }, 150);
    });

    it('should deduplicate different templates separately', (done) => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue actions for 2 different templates
      const action1: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };
      const action2: UiActionDto = {
        id: '2',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-456' },
      };
      const action3: UiActionDto = {
        id: '3',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);
      service.queueAction(sessionId, action3, subscriber);

      // Wait for debounce to flush
      setTimeout(() => {
        // Should emit 2 actions (last for each template)
        expect(emittedActions).toHaveLength(2);

        const template123Action = emittedActions.find(
          (a: any) => a.data.payload?.templateId === 'template-123',
        );
        const template456Action = emittedActions.find(
          (a: any) => a.data.payload?.templateId === 'template-456',
        );

        expect(template123Action).toMatchObject({
          event: 'ui_action',
          data: expect.objectContaining({ id: '3' }), // Last one wins
        });
        expect(template456Action).toMatchObject({
          event: 'ui_action',
          data: expect.objectContaining({ id: '2' }),
        });
        done();
      }, 150);
    });

    it('should flush immediately on forceFlush', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      const action: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action, subscriber);

      // Force flush immediately (don't wait for debounce)
      await service.forceFlush(sessionId, subscriber);

      // Should emit immediately
      expect(emittedActions).toHaveLength(1);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '1' }),
      });
    });

    it('should rate-limit emissions during forceFlush', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];
      const emissionTimestamps: number[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
        emissionTimestamps.push(Date.now());
      });

      // Queue 5 actions (not deduplicated - different payloads)
      for (let i = 1; i <= 5; i++) {
        const action: UiActionDto = {
          id: `${i}`,
          type: 'PROFILE_ITEMS_STAGED',
          payload: { section: `section-${i}`, created: [] },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      const startTime = Date.now();
      await service.forceFlush(sessionId, subscriber);
      const endTime = Date.now();

      // Should emit all 5 actions
      expect(emittedActions).toHaveLength(5);

      // Should take at least 200ms (4 delays of 50ms each between 5 actions)
      const totalTime = endTime - startTime;
      expect(totalTime).toBeGreaterThanOrEqual(180); // Allow some margin

      // Verify spacing between emissions (should be ~50ms apart)
      for (let i = 1; i < emissionTimestamps.length; i++) {
        const gap = emissionTimestamps[i] - emissionTimestamps[i - 1];
        expect(gap).toBeGreaterThanOrEqual(45); // Allow some margin
        expect(gap).toBeLessThan(100); // But not too slow
      }
    });

    it('should cleanup queue on cleanup', (done) => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      const action: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action, subscriber);

      // Cleanup before debounce fires
      service.cleanup(sessionId);

      // Wait longer than debounce
      setTimeout(() => {
        // Should NOT emit (queue was cleaned up)
        expect(emittedActions).toHaveLength(0);
        done();
      }, 150);
    });
  });
});
