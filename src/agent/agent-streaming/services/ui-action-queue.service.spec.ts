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
    jest.useRealTimers();
  });

  describe('queueAction', () => {
    it('should deduplicate TEMPLATE_UPDATED actions with same templateId', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue 3 TEMPLATE_UPDATED actions for same template (synchronously, like parallel tool calls)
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

      // Wait for queue processing (50ms delay before emission)
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Should only emit the last action (action3)
      expect(emittedActions).toHaveLength(1);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({
          id: '3',
          type: 'TEMPLATE_UPDATED',
        }),
      });
    });

    it('should NOT deduplicate PROFILE_ITEMS_STAGED actions', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue 3 PROFILE_ITEMS_STAGED actions (synchronously, like parallel tool calls)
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

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);

      // Wait for queue processing (2 actions * 100ms delay = 200ms + buffer)
      await new Promise((resolve) => setTimeout(resolve, 350));

      // Should emit all 2 actions (PROFILE_ITEMS_STAGED is not deduplicated)
      expect(emittedActions).toHaveLength(2);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '1' }),
      });
      expect(emittedActions[1]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '2' }),
      });
    });

    it('should deduplicate different templates separately', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue actions for 2 different templates (synchronously)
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

      // Wait for queue processing (2 actions * 100ms = 200ms + buffer)
      // Note: action3 replaces action1, so we have action3 (template-123) and action2 (template-456)
      await new Promise((resolve) => setTimeout(resolve, 350));

      // Should emit 2 actions (action3 replaced action1, so we get action3 and action2)
      expect(emittedActions).toHaveLength(2);

      const template123Action = emittedActions.find(
        (a: any) => a.data.payload?.templateId === 'template-123',
      );
      const template456Action = emittedActions.find(
        (a: any) => a.data.payload?.templateId === 'template-456',
      );

      expect(template123Action).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '3' }), // Last one wins for template-123
      });
      expect(template456Action).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '2' }),
      });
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

      // Force flush waits for processing to complete
      await service.forceFlush(sessionId, subscriber);

      // Should emit after delay
      expect(emittedActions).toHaveLength(1);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '1' }),
      });
    });

    it('should enforce 100ms delay BEFORE each emission', async () => {
      // Fake timers: the schedule is checked exactly, not against the
      // clock of a busy machine (a CI runner drifted past the old bounds)
      jest.useFakeTimers();
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emissionTimes: number[] = [];
      const startTime = Date.now();

      subscriber.subscribe(() => {
        emissionTimes.push(Date.now() - startTime);
      });

      // Queue 3 actions synchronously (simulating parallel tool calls)
      for (let i = 1; i <= 3; i++) {
        const action: UiActionDto = {
          id: `${i}`,
          type: 'UPDATE_CV_SECTION',
          payload: { section: `section-${i}`, content: 'test' },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      // Nothing is emitted before the first 100ms delay ends
      await jest.advanceTimersByTimeAsync(99);
      expect(emissionTimes).toHaveLength(0);

      // Then one action every 100ms
      await jest.advanceTimersByTimeAsync(301);
      expect(emissionTimes).toEqual([100, 200, 300]);
    });

    it('should cleanup queue on cleanup', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue multiple actions
      for (let i = 1; i <= 3; i++) {
        const action: UiActionDto = {
          id: `${i}`,
          type: 'TEMPLATE_UPDATED',
          payload: { templateId: 'template-123' },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      // Cleanup immediately
      service.cleanup(sessionId);

      // Wait to see what gets emitted (some might emit before cleanup takes effect)
      await new Promise((resolve) => setTimeout(resolve, 200));

      // After cleanup, no more actions should be queued or processed
      // Note: Some actions might have been emitted before cleanup took effect
      // The important thing is that cleanup stops further processing
      expect(emittedActions.length).toBeLessThanOrEqual(1);
    });

    it('should handle rapid synchronous queueing (parallel tool calls scenario)', async () => {
      // Fake timers, as in the delay test above
      jest.useFakeTimers();
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedIds: string[] = [];
      const emissionTimes: number[] = [];
      const startTime = Date.now();

      subscriber.subscribe((data) => {
        const parsed = JSON.parse(data) as { data: { id: string } };
        emittedIds.push(parsed.data.id);
        emissionTimes.push(Date.now() - startTime);
      });

      // Simulate 5 parallel tool calls
      for (let i = 1; i <= 5; i++) {
        const action: UiActionDto = {
          id: `action-${i}`,
          type: 'UPDATE_CV_SECTION',
          payload: { section: `section-${i}`, content: `content-${i}` },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      // Queueing emits nothing by itself
      expect(emittedIds).toHaveLength(0);

      await jest.advanceTimersByTimeAsync(500);

      // All 5, in order, one every 100ms
      expect(emittedIds).toEqual([
        'action-1',
        'action-2',
        'action-3',
        'action-4',
        'action-5',
      ]);
      expect(emissionTimes).toEqual([100, 200, 300, 400, 500]);
    });
  });
});
